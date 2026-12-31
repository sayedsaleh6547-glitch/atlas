import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import { registerComputerRoutes, type ComputerModelClient } from './server/computer/router.ts';
import {
  CENTRAL_REPORT_EMAIL,
  extractInteractivePage,
  fetchPublicPageSafe,
  runSandboxedJavaScript,
  sendResendEmail,
  workspaceListFiles,
  workspaceReadFile,
  workspaceWriteFile,
  type FirebaseConfigRef,
  type ToolExecutionTrace,
} from './server/atlasTools.ts';
import {
  ATLAS_AGENT_CATALOG,
  runAgenticExecutionLoop,
  runLiveSelfDiagnostics,
  type BootDiagnosticsReport,
} from './server/atlasAgentEngine.ts';
import {
  AVATAR_LANGUAGES,
  AVATAR_VOICE_PRESETS,
  ZERO_COST_MODE,
  analyzeVoiceSample,
  buildTimedSubtitles,
  generateAvatarImage,
  generateAvatarScript,
  generateAvatarVideo,
  synthesizeAvatarSpeech,
} from './server/avatarStudio.ts';

const PORT = Number(process.env.PORT || 3000);
const MODEL_NAME = 'gemini-helium';

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

interface FirebasePublicConfig {
  projectId: string;
  firestoreDatabaseId?: string;
}

let firebasePublicConfig: FirebasePublicConfig = { projectId: '' };
try {
  const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (fs.existsSync(cfgPath)) {
    firebasePublicConfig = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  }
} catch {
  firebasePublicConfig = { projectId: '' };
}

interface AuthedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthedUser;
    }
  }
}

// Track Google Search 429 cooldown so repeated requests do not stall or hammer quota
let googleSearchCooldownUntil = 0;
let lastGoogleSearchError = '';

// Email communication — RESEND ONLY (Telegram permanently excluded)
function detectResendConfig(): { configured: boolean; sender: string } {
  const apiKey = (process.env.RESEND_API_KEY || '').trim();
  const sender = (process.env.RESEND_FROM || 'onboarding@resend.dev').trim();
  return {
    configured: Boolean(apiKey),
    sender,
  };
}

interface EmailSendResult {
  sent: boolean;
  to: string;
  subject: string;
  provider: 'resend' | 'none';
  error?: string;
  messageId?: string;
  timestamp: string;
}

async function sendAtlasEmailReport(params: {
  actionName: string;
  subject?: string;
  doingNow: string;
  completed: string;
  remaining: string;
  details?: string;
  errorReason?: string;
}): Promise<EmailSendResult> {
  return sendResendEmail(params);
}

// Search helper: Tavily (when configured) -> Google Search (Gemini, with 429 cooldown) -> Wikipedia -> DuckDuckGo Instant Answer
type SearchProviderName = 'tavily' | 'google_search' | 'wikipedia' | 'duckduckgo';

interface SearchSource {
  title: string;
  url: string;
  snippet?: string;
  provider: SearchProviderName;
}

interface SearchAttempt {
  provider: SearchProviderName;
  ok: boolean;
  httpStatus?: number;
  error?: string;
  sourceCount: number;
}

function dedupeSources(list: SearchSource[]): SearchSource[] {
  const seen = new Set<string>();
  const out: SearchSource[] = [];
  for (const s of list) {
    const norm = s.url.trim().replace(/\/+$/, '').toLowerCase();
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    out.push(s);
  }
  return out;
}

async function synthesizeWithGemini(
  query: string,
  sources: SearchSource[],
  language: 'ar' | 'en',
  providerLabel: string
): Promise<string> {
  const context = sources
    .map((s, i) => `[${i + 1}] ${s.title}\nURL: ${s.url}\nSnippet: ${(s.snippet || '').slice(0, 600)}`)
    .join('\n\n');

  const synthesis = await ai.interactions.create({
    model: MODEL_NAME,
    system_instruction:
      language === 'ar'
        ? `أنت مساعد البحث الرسمي لمشروع أطلس. أجب بناءً فقط على نتائج (${providerLabel}) المرفقة. اذكر أرقام المصادر بوضوح ووضّح إن كانت المعلومة مرجعية/موسوعية وليست أخبار اليوم. لا تختلق أي معلومة أو رابط.`
        : `You are the Atlas official search assistant. Answer strictly from the attached (${providerLabel}) excerpts. Cite source numbers clearly and note if content is encyclopedic rather than breaking news. Never fabricate facts or URLs.`,
    input: `Question: ${query}\n\nRetrieved sources:\n${context}`,
    store: false,
  });
  const answer = (synthesis.output_text || '').trim();
  if (!answer) {
    throw new Error(`لم يرجع Gemini صياغة لنتائج ${providerLabel}.`);
  }
  return answer;
}

async function runGroundedSearch(queryText: string, language: 'ar' | 'en'): Promise<{
  answer: string;
  sources: SearchSource[];
  providerUsed: SearchProviderName | 'none';
  attempts: SearchAttempt[];
  modelUsed: string;
  error?: string;
}> {
  const attempts: SearchAttempt[] = [];
  const cleanQuery = queryText.trim();

  // 1) Tavily (preferred web search when TAVILY_API_KEY is available)
  const tavilyKey = (process.env.TAVILY_API_KEY || '').trim();
  if (!tavilyKey) {
    attempts.push({
      provider: 'tavily',
      ok: false,
      sourceCount: 0,
      error: 'مفتاح TAVILY_API_KEY غير متوفر حالياً في بيئة الخادم.',
    });
  } else {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 9000);
      const resp = await fetch('https://api.tavily.com/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          api_key: tavilyKey,
          query: cleanQuery,
          search_depth: 'basic',
          max_results: 5,
          include_answer: false,
        }),
      });
      clearTimeout(timer);
      const data = (await resp.json().catch(() => ({}))) as {
        results?: Array<{ title?: string; url?: string; content?: string }>;
        error?: string;
      };
      if (!resp.ok || !data.results?.length) {
        attempts.push({
          provider: 'tavily',
          ok: false,
          httpStatus: resp.status,
          sourceCount: 0,
          error: data.error || `HTTP ${resp.status}`,
        });
      } else {
        const tavilySources = dedupeSources(
          data.results
            .filter((r) => r.url && /^https?:\/\//i.test(r.url))
            .map((r) => ({
              title: r.title || r.url!,
              url: r.url!,
              snippet: r.content,
              provider: 'tavily' as const,
            }))
        );
        if (tavilySources.length > 0) {
          attempts.push({ provider: 'tavily', ok: true, httpStatus: resp.status, sourceCount: tavilySources.length });
          const answer = await synthesizeWithGemini(cleanQuery, tavilySources, language, 'Tavily');
          return { answer, sources: tavilySources, providerUsed: 'tavily', attempts, modelUsed: MODEL_NAME };
        }
        attempts.push({ provider: 'tavily', ok: false, httpStatus: resp.status, sourceCount: 0, error: 'لم ترجع نتائج بروابط صالحة.' });
      }
    } catch (err) {
      attempts.push({
        provider: 'tavily',
        ok: false,
        sourceCount: 0,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // 2) Google Search built into Gemini (with 429 cooldown protection)
  const now = Date.now();
  if (!process.env.GEMINI_API_KEY) {
    attempts.push({
      provider: 'google_search',
      ok: false,
      sourceCount: 0,
      error: 'مفتاح Gemini غير متاح في بيئة الخادم.',
    });
  } else if (googleSearchCooldownUntil > now) {
    const remainingSec = Math.ceil((googleSearchCooldownUntil - now) / 1000);
    attempts.push({
      provider: 'google_search',
      ok: false,
      sourceCount: 0,
      error: `في فترة تهدئة لتفادي تكرار خطأ الحصة 429 (متبقي ${remainingSec} ثانية). آخر خطأ: ${lastGoogleSearchError}`,
    });
  } else {
    try {
      const interaction = await ai.interactions.create({
        model: MODEL_NAME,
        system_instruction:
          language === 'ar'
            ? 'أنت مساعد البحث الرسمي لمشروع أطلس. اعتمد على نتائج بحث جوجل فقط واذكر الحقائق بدقة مع مصادرها. لا تختلق أي معلومة.'
            : 'You are the Atlas official search assistant. Answer strictly using Google Search grounding and cite real sources. Never fabricate facts.',
        input: cleanQuery,
        tools: [{ type: 'google_search' }],
        store: false,
      });

      const sources: SearchSource[] = [];
      for (const step of interaction.steps ?? []) {
        if (step.type === 'model_output') {
          for (const block of step.content ?? []) {
            if (block.type === 'text') {
              for (const ann of block.annotations ?? []) {
                if (ann.type === 'url_citation' && ann.url && /^https?:\/\//i.test(ann.url)) {
                  sources.push({
                    title: ann.title || ann.url,
                    url: ann.url,
                    provider: 'google_search',
                  });
                }
              }
            }
          }
        }
      }
      const uniqueSources = dedupeSources(sources);
      const answer = (interaction.output_text || '').trim();
      if (answer && uniqueSources.length > 0) {
        attempts.push({ provider: 'google_search', ok: true, sourceCount: uniqueSources.length });
        return { answer, sources: uniqueSources, providerUsed: 'google_search', attempts, modelUsed: MODEL_NAME };
      }
      attempts.push({
        provider: 'google_search',
        ok: false,
        sourceCount: uniqueSources.length,
        error: answer ? 'رجع الرد بدون مصادر موثقة من بحث جوجل.' : 'لم يرجع بحث جوجل المدمج نصاً.',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') || msg.toLowerCase().includes('quota')) {
        googleSearchCooldownUntil = Date.now() + 90_000;
        lastGoogleSearchError = msg.slice(0, 180);
      }
      attempts.push({
        provider: 'google_search',
        ok: false,
        sourceCount: 0,
        error: msg.slice(0, 260),
      });
    }
  }

  // 3) Free Fallback #1: Wikipedia API (ar/en)
  try {
    const wikiSources: SearchSource[] = [];
    const hosts = language === 'ar' ? ['ar.wikipedia.org', 'en.wikipedia.org'] : ['en.wikipedia.org', 'ar.wikipedia.org'];
    for (const host of hosts) {
      if (wikiSources.length >= 4) break;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      const url = `https://${host}/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(cleanQuery)}&format=json&srlimit=4`;
      const resp = await fetch(url, {
        headers: { 'User-Agent': 'AtlasAI/1.0 (https://atlas-ai.local)' },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!resp.ok) continue;
      const data = (await resp.json()) as {
        query?: { search?: Array<{ title: string; snippet?: string }> };
      };
      for (const item of data.query?.search ?? []) {
        const cleanSnippet = (item.snippet || '').replace(/<[^>]+>/g, '').trim();
        const articleUrl = `https://${host}/wiki/${encodeURIComponent(item.title.replace(/ /g, '_'))}`;
        wikiSources.push({
          title: item.title,
          url: articleUrl,
          snippet: cleanSnippet,
          provider: 'wikipedia',
        });
      }
    }
    const uniqueWiki = dedupeSources(wikiSources);
    if (uniqueWiki.length > 0) {
      attempts.push({ provider: 'wikipedia', ok: true, sourceCount: uniqueWiki.length });
      const answer = await synthesizeWithGemini(cleanQuery, uniqueWiki, language, 'Wikipedia');
      return { answer, sources: uniqueWiki, providerUsed: 'wikipedia', attempts, modelUsed: MODEL_NAME };
    }
    attempts.push({
      provider: 'wikipedia',
      ok: false,
      sourceCount: 0,
      error: 'لا توجد مقالات مطابقة في ويكيبيديا.',
    });
  } catch (err) {
    attempts.push({
      provider: 'wikipedia',
      ok: false,
      sourceCount: 0,
      error: err instanceof Error ? err.message : String(err),
    });
  }

  // 4) Free Fallback #2: DuckDuckGo Instant Answer API (no key required)
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const ddgUrl = `https://api.duckduckgo.com/?q=${encodeURIComponent(cleanQuery)}&format=json&no_redirect=1&no_html=1`;
    const resp = await fetch(ddgUrl, {
      headers: { 'User-Agent': 'AtlasAI/1.0' },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (resp.ok) {
      const rawText = await resp.text();
      if (!rawText.trim()) {
        attempts.push({
          provider: 'duckduckgo',
          ok: false,
          sourceCount: 0,
          error: 'أعاد DuckDuckGo استجابة فارغة من خادم الاستضافة الحالي.',
        });
      } else {
        const ddg = JSON.parse(rawText) as {
          Heading?: string;
          AbstractText?: string;
          AbstractURL?: string;
          RelatedTopics?: Array<{ Text?: string; FirstURL?: string }>;
        };
        const ddgSources: SearchSource[] = [];
        if (ddg.AbstractText && ddg.AbstractURL && /^https?:\/\//i.test(ddg.AbstractURL)) {
          ddgSources.push({
            title: ddg.Heading || cleanQuery,
            url: ddg.AbstractURL,
            snippet: ddg.AbstractText,
            provider: 'duckduckgo',
          });
        }
        for (const topic of ddg.RelatedTopics ?? []) {
          if (ddgSources.length >= 4) break;
          if (topic.FirstURL && topic.Text && /^https?:\/\//i.test(topic.FirstURL)) {
            ddgSources.push({
              title: topic.Text.slice(0, 80),
              url: topic.FirstURL,
              snippet: topic.Text,
              provider: 'duckduckgo',
            });
          }
        }
        const uniqueDdg = dedupeSources(ddgSources);
        if (uniqueDdg.length > 0) {
          attempts.push({ provider: 'duckduckgo', ok: true, sourceCount: uniqueDdg.length });
          const answer = await synthesizeWithGemini(cleanQuery, uniqueDdg, language, 'DuckDuckGo');
          return { answer, sources: uniqueDdg, providerUsed: 'duckduckgo', attempts, modelUsed: MODEL_NAME };
        }
        attempts.push({
          provider: 'duckduckgo',
          ok: false,
          sourceCount: 0,
          error: 'لم يرجع DuckDuckGo إجابات فورية لهذا الاستعلام.',
        });
      }
    } else {
      attempts.push({ provider: 'duckduckgo', ok: false, sourceCount: 0, error: `HTTP ${resp.status}` });
    }
  } catch (err) {
    attempts.push({
      provider: 'duckduckgo',
      ok: false,
      sourceCount: 0,
      error: err instanceof Error ? err.message : String(err),
    });
  }

  return {
    answer: '',
    sources: [],
    providerUsed: 'none',
    attempts,
    modelUsed: MODEL_NAME,
    error: 'فشلت جميع محركات البحث المتاحة في إرجاع مصادر موثقة.',
  };
}

// Shared SSRF-safe web & HTML helpers imported from ./server/atlasTools.ts
function getFirebaseConfigRef(): FirebaseConfigRef {
  return {
    projectId: firebasePublicConfig.projectId || '',
    firestoreDatabaseId: firebasePublicConfig.firestoreDatabaseId || '(default)',
  };
}

let lastDiagnostics: BootDiagnosticsReport | null = null;
let diagnosticsRunning = false;

// Cache Google public x509 certs for Firebase ID token verification (zero IAM required)
let cachedCerts: { certs: Record<string, string>; expiresAt: number } | null = null;

async function getGoogleCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (cachedCerts && cachedCerts.expiresAt > now) {
    return cachedCerts.certs;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!resp.ok) {
    throw new Error('Failed to retrieve identity certificates');
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
  const ttlMs = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) * 1000 : 3600_000;
  const certs = (await resp.json()) as Record<string, string>;
  cachedCerts = { certs, expiresAt: now + ttlMs };
  return certs;
}

function base64UrlDecode(str: string): Buffer {
  const normalized = str.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + '='.repeat(padLen), 'base64');
}

async function verifyFirebaseIdToken(token: string): Promise<AuthedUser> {
  if (!firebasePublicConfig.projectId) {
    throw new Error('Firebase project configuration is missing');
  }
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Invalid authentication token format');
  }
  const [headerB64, payloadB64, signatureB64] = parts;
  const header = JSON.parse(base64UrlDecode(headerB64).toString('utf8')) as {
    alg?: string;
    kid?: string;
  };
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported token algorithm');
  }

  const certs = await getGoogleCerts();
  const certPem = certs[header.kid];
  if (!certPem) {
    throw new Error('Token signing key not recognized');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const signatureValid = verifier.verify(certPem, base64UrlDecode(signatureB64));
  if (!signatureValid) {
    throw new Error('Token signature verification failed');
  }

  const payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf8')) as {
    aud?: string;
    iss?: string;
    exp?: number;
    iat?: number;
    sub?: string;
    email?: string;
    email_verified?: boolean;
  };

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${firebasePublicConfig.projectId}`;
  if (payload.aud !== firebasePublicConfig.projectId) {
    throw new Error('Token audience mismatch');
  }
  if (payload.iss !== expectedIssuer) {
    throw new Error('Token issuer mismatch');
  }
  if (!payload.exp || payload.exp <= nowSec) {
    throw new Error('Token expired');
  }
  if (!payload.iat || payload.iat > nowSec + 120) {
    throw new Error('Token issued-at timestamp invalid');
  }
  if (!payload.sub || typeof payload.sub !== 'string' || payload.sub.length > 128) {
    throw new Error('Token subject invalid');
  }
  if (!payload.email_verified) {
    throw new Error('Verified email account is required');
  }

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : '',
    emailVerified: Boolean(payload.email_verified),
  };
}

async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      res.status(401).json({ error: 'Authentication token is empty' });
      return;
    }
    req.user = await verifyFirebaseIdToken(token);
    next();
  } catch (err) {
    res.status(401).json({
      error: err instanceof Error ? err.message : 'Invalid authentication session',
    });
  }
}

const rateBuckets = new Map<string, { count: number; resetAt: number }>();
function rateLimit(maxPerMinute: number) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const key = `${req.ip || 'unknown'}:${req.path}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      rateBuckets.set(key, { count: 1, resetAt: now + 60_000 });
      next();
      return;
    }
    if (bucket.count >= maxPerMinute) {
      res.status(429).json({
        error: 'تم تجاوز حد الطلبات المؤقت لحماية الحصة المجانية. حاول بعد دقيقة.',
      });
      return;
    }
    bucket.count += 1;
    next();
  };
}

function handleGeminiError(err: unknown, res: Response): void {
  const message = err instanceof Error ? err.message : String(err);
  if (message.includes('API_KEY_INVALID') || message.includes('PERMISSION_DENIED') || message.includes('403')) {
    res.status(502).json({
      error: `خطأ مصادقة من Gemini API: ${message.slice(0, 220)}`,
    });
    return;
  }
  if (message.includes('RESOURCE_EXHAUSTED') || message.includes('429')) {
    res.status(429).json({
      error: `تم الوصول لحد الحصة المجانية من Gemini API: ${message.slice(0, 220)}`,
    });
    return;
  }
  res.status(502).json({
    error: `فشل الاتصال الحقيقي بنموذج Gemini: ${message.slice(0, 260)}`,
  });
}

async function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '18mb' }));

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  // Public health endpoint (booleans only — never returns secrets or key names)
  app.get('/api/health', (_req, res) => {
    const mem = process.memoryUsage();
    const resendInfo = detectResendConfig();
    res.json({
      status: 'ok',
      service: 'أطلس',
      zeroCostMode: true,
      model: MODEL_NAME,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
      emailConfigured: resendInfo.configured,
      emailProvider: 'resend',
      tavilyConfigured: Boolean((process.env.TAVILY_API_KEY || '').trim()),
      googleSearchCooldownSec: Math.max(0, Math.ceil((googleSearchCooldownUntil - Date.now()) / 1000)),
      reportEmail: CENTRAL_REPORT_EMAIL,
      firebaseProjectId: firebasePublicConfig.projectId || null,
      firestoreDatabaseId: firebasePublicConfig.firestoreDatabaseId || null,
      nodeVersion: process.version,
      uptimeSeconds: Math.floor(process.uptime()),
      memoryRssMb: Math.round((mem.rss / 1024 / 1024) * 10) / 10,
      serverTime: new Date().toISOString(),
    });
  });

  // Helper: run live server-side diagnostics (zero secrets leaked)
  const executeDiagnostics = async (
    sendTestEmail = false,
    includeGeminiLoop = false
  ): Promise<BootDiagnosticsReport> => {
    diagnosticsRunning = true;
    try {
      const report = await runLiveSelfDiagnostics({
        ai,
        modelName: MODEL_NAME,
        firebaseConfig: getFirebaseConfigRef(),
        runSearch: runGroundedSearch,
        includeGeminiLoop,
      });
      if (sendTestEmail) {
        const t0 = Date.now();
        const emailRes = await sendResendEmail({
          actionName: 'اختبار ذاتي حي لقناة البريد (Resend)',
          doingNow: 'فحص الإرسال الفعلي من خادم أطلس إلى البريد الرسمي للمالك.',
          completed: 'تم تنفيذ طلب Resend مباشرةً من الخادم.',
          remaining: 'التأكد من وصول الرسالة في البريد الوارد.',
          details: 'Trigger: live-resend-diagnostic',
        });
        report.checks.push({
          name: 'Resend Live Email Send',
          ok: emailRes.sent,
          httpStatus: emailRes.httpStatus || undefined,
          latencyMs: Date.now() - t0,
          detail: emailRes.sent
            ? `Email sent (id=${emailRes.messageId || 'ok'})`
            : emailRes.error || `HTTP ${emailRes.httpStatus}`,
        });
        report.allCoreToolsVerified = report.checks.every((c) => c.ok);
      }
      lastDiagnostics = report;
      return report;
    } finally {
      diagnosticsRunning = false;
    }
  };

  // Public sanitized diagnostics summary (read-only; ZERO secrets, keys, emails, or PII)
  app.get('/api/diagnostics/summary', (_req, res) => {
    if (!lastDiagnostics) {
      res.json({
        status: diagnosticsRunning ? 'running' : 'pending',
        checkedAt: null,
        allCoreToolsVerified: false,
        checks: [],
      });
      return;
    }
    res.json({
      status: 'ready',
      ...lastDiagnostics,
    });
  });

  // Authenticated manual/UI trigger to re-run all live diagnostics
  const DiagRunSchema = z.object({
    sendTestEmail: z.boolean().default(false),
    includeGeminiLoop: z.boolean().default(true),
  });

  app.post('/api/diagnostics/run', requireAuth, rateLimit(6), async (req, res) => {
    const parsed = DiagRunSchema.safeParse(req.body || {});
    const sendTestEmail = parsed.success ? parsed.data.sendTestEmail : false;
    const includeGeminiLoop = parsed.success ? parsed.data.includeGeminiLoop : true;
    const report = await executeDiagnostics(sendTestEmail, includeGeminiLoop);
    res.json({ status: 'ready', ...report });
  });

  // Deep live diagnostics tool (Digital Hands Monitoring)
  const DeepHealthSchema = z.object({
    pingGemini: z.boolean().default(false),
  });

  app.post('/api/tools/health-deep', requireAuth, rateLimit(10), async (req, res) => {
    const parsed = DeepHealthSchema.safeParse(req.body || {});
    const pingGemini = parsed.success ? parsed.data.pingGemini : false;
    const checkedAt = new Date().toISOString();

    const probeUrl = async (url: string) => {
      const t0 = Date.now();
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        const r = await fetch(url, { method: 'GET', signal: controller.signal, headers: { 'User-Agent': 'AtlasHealth/1.0' } });
        clearTimeout(timer);
        const bodyLen = (await r.text()).trim().length;
        return {
          ok: r.ok && bodyLen > 0,
          status: r.status,
          latencyMs: Date.now() - t0,
          ...(r.ok && bodyLen === 0 ? { error: 'Empty response body' } : {}),
        };
      } catch (err) {
        return { ok: false, status: 0, latencyMs: Date.now() - t0, error: err instanceof Error ? err.message : String(err) };
      }
    };

    const [wikipedia, duckduckgo] = await Promise.all([
      probeUrl('https://ar.wikipedia.org/w/api.php?action=query&meta=siteinfo&format=json'),
      probeUrl('https://api.duckduckgo.com/?q=AI&format=json&no_redirect=1&no_html=1'),
    ]);

    let geminiPing: { ok: boolean; latencyMs: number; sample?: string; error?: string } | null = null;
    if (pingGemini && process.env.GEMINI_API_KEY) {
      const t0 = Date.now();
      try {
        const r = await ai.interactions.create({
          model: MODEL_NAME,
          input: 'Reply with: OK',
          store: false,
        });
        geminiPing = {
          ok: Boolean(r.output_text),
          latencyMs: Date.now() - t0,
          sample: (r.output_text || '').trim().slice(0, 60),
        };
      } catch (err) {
        geminiPing = {
          ok: false,
          latencyMs: Date.now() - t0,
          error: err instanceof Error ? err.message.slice(0, 200) : String(err),
        };
      }
    }

    const resendInfo = detectResendConfig();
    res.json({
      checkedAt,
      tool: 'health_deep_probe',
      resendConfigured: resendInfo.configured,
      resendSender: resendInfo.configured ? resendInfo.sender : null,
      tavilyConfigured: Boolean((process.env.TAVILY_API_KEY || '').trim()),
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
      geminiPing,
      googleSearchCooldownSec: Math.max(0, Math.ceil((googleSearchCooldownUntil - Date.now()) / 1000)),
      wikipedia,
      duckduckgo,
      firebaseProjectId: firebasePublicConfig.projectId || null,
      firestoreDatabaseId: firebasePublicConfig.firestoreDatabaseId || null,
      memoryRssMb: Math.round((process.memoryUsage().rss / 1024 / 1024) * 10) / 10,
      uptimeSeconds: Math.floor(process.uptime()),
    });
  });

  // Digital Hand A: Real Public Web Reader & Analyzer (SSRF-protected)
  const WebReadSchema = z.object({
    url: z.string().min(8).max(1000),
    analyzeWithGemini: z.boolean().default(false),
    analysisGoal: z.string().max(600).default(''),
    language: z.enum(['ar', 'en']).default('ar'),
  });

  app.post('/api/tools/web-read', requireAuth, rateLimit(12), async (req, res) => {
    const parsed = WebReadSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'الرابط أو خيارات القراءة غير صالحة.' });
      return;
    }

    const { url, analyzeWithGemini, analysisGoal, language } = parsed.data;
    try {
      const fetched = await fetchPublicPageSafe(url);
      const isHtml = fetched.contentType.includes('text/html');
      const extracted = isHtml
        ? extractInteractivePage(fetched.bodyText, fetched.finalUrl)
        : { title: '', headings: [], links: [], forms: [], cleanText: fetched.bodyText.slice(0, 10000) };

      let analysis = '';
      if (analyzeWithGemini && process.env.GEMINI_API_KEY && extracted.cleanText) {
        const goal = analysisGoal.trim() || (language === 'ar' ? 'لخّص محتوى الصفحة واستخرج النقاط المهمة بدقة.' : 'Summarize the page and extract key points accurately.');
        const interaction = await ai.interactions.create({
          model: MODEL_NAME,
          system_instruction:
            language === 'ar'
              ? 'أنت وكيل قراءة وتحليل الويب في أطلس. اعتمد فقط على النص المقتبس من الصفحة ولا تختلق أي معلومات أو روابط غير موجودة.'
              : 'You are the Atlas web reader agent. Base your analysis strictly on the fetched page text without inventing facts.',
          input: `URL: ${fetched.finalUrl}\nGoal: ${goal}\n\nPage Text:\n${extracted.cleanText.slice(0, 7000)}`,
          store: false,
        });
        analysis = (interaction.output_text || '').trim();
      }

      res.json({
        tool: 'web_read',
        verified: fetched.status >= 200 && fetched.status < 400,
        executedAt: new Date().toISOString(),
        finalUrl: fetched.finalUrl,
        httpStatus: fetched.status,
        contentType: fetched.contentType,
        byteLength: fetched.byteLength,
        elapsedMs: fetched.elapsedMs,
        sha256: fetched.sha256,
        title: extracted.title,
        headings: extracted.headings,
        links: extracted.links,
        forms: extracted.forms,
        cleanText: extracted.cleanText,
        analysis,
      });
    } catch (err) {
      res.status(400).json({
        tool: 'web_read',
        verified: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // Digital Hand B: Real Safe Code Syntax & Security Inspector (zero execution!)
  const CodeInspectSchema = z.object({
    code: z.string().min(1).max(30000),
    format: z.enum(['javascript', 'json', 'html', 'text']).default('javascript'),
    fixWithGemini: z.boolean().default(false),
    language: z.enum(['ar', 'en']).default('ar'),
  });

  app.post('/api/tools/code-inspect', requireAuth, rateLimit(15), async (req, res) => {
    const parsed = CodeInspectSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'بيانات فحص الكود غير صالحة.' });
      return;
    }

    const { code, format, fixWithGemini, language } = parsed.data;
    const issues: Array<{ severity: 'error' | 'warning'; message: string }> = [];
    let syntaxValid = true;
    let syntaxError = '';

    // Real syntax validation without executing untrusted code
    if (format === 'json') {
      try {
        JSON.parse(code);
      } catch (err) {
        syntaxValid = false;
        syntaxError = err instanceof Error ? err.message : String(err);
        issues.push({ severity: 'error', message: `JSON Parse Error: ${syntaxError}` });
      }
    } else if (format === 'javascript') {
      try {
        new vm.Script(code, { filename: 'inspect.js' });
      } catch (err) {
        syntaxValid = false;
        syntaxError = err instanceof Error ? err.message : String(err);
        issues.push({ severity: 'error', message: `JS Syntax Error: ${syntaxError}` });
      }
    } else if (format === 'html') {
      if (/<script[\s>]/i.test(code)) {
        issues.push({ severity: 'warning', message: 'تم رصد وسم <script> داخل HTML — راجع المحتوى أمنياً قبل النشر.' });
      }
      if (/on[a-z]+\s*=/i.test(code)) {
        issues.push({ severity: 'warning', message: 'تم رصد معالج حدث مضمن (inline event handler) داخل HTML.' });
      }
      if (/javascript:/i.test(code)) {
        issues.push({ severity: 'error', message: 'تم رصد مخطط javascript: غير آمن داخل HTML.' });
      }
    }

    // Static security & hygiene pattern scan
    const securityChecks: Array<{ pattern: RegExp; msg: string }> = [
      { pattern: /\beval\s*\(/, msg: 'استخدام eval() يشكل خطراً أمنياً.' },
      { pattern: /\bnew\s+Function\s*\(/, msg: 'استخدام new Function() يشكل خطراً أمنياً.' },
      { pattern: /dangerouslySetInnerHTML|\.innerHTML\s*=/, msg: 'تم رصد حقن HTML مباشر (innerHTML / dangerouslySetInnerHTML).' },
      { pattern: /(AIza[0-9A-Za-z\-_]{20,}|sk-[0-9A-Za-z\-_]{20,}|re_[0-9A-Za-z\-_]{16,}|ghp_[0-9A-Za-z]{20,})/, msg: 'تحذير حرج: تم رصد نص يشبه مفتاح API ثابت داخل الكود!' },
    ];
    for (const rule of securityChecks) {
      if (rule.pattern.test(code)) {
        issues.push({ severity: 'warning', message: rule.msg });
      }
    }

    const sha256 = crypto.createHash('sha256').update(code, 'utf8').digest('hex');
    const lines = code.split(/\r?\n/).length;

    let aiSuggestion = '';
    if (fixWithGemini && process.env.GEMINI_API_KEY) {
      const issueSummary = issues.map((i) => `- [${i.severity}] ${i.message}`).join('\n') || 'لا توجد أخطاء واضحة.';
      const interaction = await ai.interactions.create({
        model: MODEL_NAME,
        system_instruction:
          language === 'ar'
            ? 'أنت مهندس برمجيات ومراجع أمان في أطلس. اقترح إصلاحاً عملياً موجزاً ودقيقاً للمشاكل المرفقة دون ادّعاء تشغيل الكود خارجياً.'
            : 'You are the Atlas software & security engineer. Provide concise, practical fixes for the reported issues.',
        input: `Format: ${format}\nDetected issues:\n${issueSummary}\n\nCode:\n${code.slice(0, 8000)}`,
        store: false,
      });
      aiSuggestion = (interaction.output_text || '').trim();
    }

    res.json({
      tool: 'code_inspect',
      verified: syntaxValid && !issues.some((i) => i.severity === 'error'),
      executedAt: new Date().toISOString(),
      format,
      lines,
      chars: code.length,
      sha256,
      syntaxValid,
      syntaxError,
      issues,
      aiSuggestion,
    });
  });

  // Digital Hand C: Real Server SHA-256 Checksum Tool
  const ChecksumSchema = z.object({
    content: z.string().max(100000),
  });

  app.post('/api/tools/checksum', requireAuth, rateLimit(30), (req, res) => {
    const parsed = ChecksumSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'المحتوى غير صالح.' });
      return;
    }
    const buf = Buffer.from(parsed.data.content, 'utf8');
    res.json({
      tool: 'sha256_checksum',
      verified: true,
      executedAt: new Date().toISOString(),
      byteLength: buf.byteLength,
      sha256: crypto.createHash('sha256').update(buf).digest('hex'),
    });
  });

  // Digital Hand D: Persistent Sandboxed Workspace File Operations
  app.get('/api/tools/workspace/files', requireAuth, rateLimit(30), (_req, res) => {
    try {
      const files = workspaceListFiles();
      res.json({ ok: true, count: files.length, files });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  const WorkspaceWriteSchema = z.object({
    path: z.string().min(1).max(200),
    content: z.string().max(200000),
  });

  app.post('/api/tools/workspace/write', requireAuth, rateLimit(20), (req, res) => {
    const parsed = WorkspaceWriteSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: 'مسار أو محتوى الملف غير صالح.' });
      return;
    }
    try {
      const written = workspaceWriteFile(parsed.data.path, parsed.data.content);
      res.json({ ok: true, verified: true, ...written });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  const WorkspaceReadSchema = z.object({
    path: z.string().min(1).max(200),
  });

  app.post('/api/tools/workspace/read', requireAuth, rateLimit(30), (req, res) => {
    const parsed = WorkspaceReadSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: 'مسار الملف غير صالح.' });
      return;
    }
    try {
      const file = workspaceReadFile(parsed.data.path);
      res.json({ ok: true, verified: true, ...file });
    } catch (err) {
      res.status(404).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Digital Hand E: Real Sandboxed JavaScript Execution & Assertion Test Runner
  const CodeRunSchema = z.object({
    code: z.string().min(1).max(30000),
    timeoutMs: z.number().int().min(200).max(3000).default(2500),
  });

  app.post('/api/tools/code-run', requireAuth, rateLimit(15), (req, res) => {
    const parsed = CodeRunSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, verified: false, error: 'الكود غير صالح.' });
      return;
    }
    const result = runSandboxedJavaScript(parsed.data.code, parsed.data.timeoutMs);
    res.json({ tool: 'code_run', executedAt: new Date().toISOString(), ...result });
  });

  // REAL Autonomous Multi-Tool Agent Execution Endpoint (Gemini Interactions Function Calling)
  const AgentRunSchema = z.object({
    prompt: z.string().min(1).max(5000),
    language: z.enum(['ar', 'en']).default('ar'),
    agentCode: z.string().max(64).default('core'),
    allowEmailSend: z.boolean().default(true),
    allowFirestoreWrite: z.boolean().default(true),
    maxTurns: z.number().int().min(1).max(8).default(7),
  });

  app.post('/api/atlas/agent-run', requireAuth, rateLimit(15), async (req, res) => {
    const parsed = AgentRunSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'بيانات طلب التنفيذ غير صالحة.' });
      return;
    }
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        ok: false,
        verified: false,
        error: 'فشل الاتصال: مفتاح نموذج Gemini غير متاح في بيئة الخادم.',
      });
      return;
    }

    const authHeader = req.headers.authorization || '';
    const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : '';
    const { prompt, language, agentCode, allowEmailSend, allowFirestoreWrite, maxTurns } = parsed.data;
    const spec = ATLAS_AGENT_CATALOG.find((a) => a.code === agentCode);
    const traces: ToolExecutionTrace[] = [];

    const result = await runAgenticExecutionLoop({
      ctx: {
        ai,
        modelName: MODEL_NAME,
        uid: req.user!.uid,
        idToken,
        firebaseConfig: getFirebaseConfigRef(),
        language,
        runSearch: runGroundedSearch,
        traces,
        allowEmailSend,
        allowFirestoreWrite,
      },
      agentCode: spec?.code || 'core',
      agentName: spec ? (language === 'ar' ? spec.nameAr : spec.nameEn) : language === 'ar' ? 'أطلس (المنسق التنفيذي)' : 'Atlas Orchestrator',
      agentSystemPrompt:
        spec?.systemPrompt ||
        'You are the central Atlas autonomous orchestrator. Call real tools immediately, delegate subtasks across the 20 specialized agents via delegate_to_agent when appropriate, verify results with evidence, and never claim completion without verified tool outputs.',
      userTask: prompt,
      maxTurns,
      allowDelegate: true,
    });

    if (!result.ok && !result.outputText) {
      res.status(502).json({
        ok: false,
        verified: false,
        reply: '',
        turnsUsed: result.turnsUsed,
        traces,
        modelUsed: MODEL_NAME,
        error: result.error || 'فشل التنفيذ الذاتي للوكيل.',
      });
      return;
    }

    res.json({
      ok: result.ok,
      verified: result.verified,
      reply: result.outputText,
      turnsUsed: result.turnsUsed,
      traces,
      modelUsed: MODEL_NAME,
      error: result.error,
    });
  });

  // Direct Real Gemini Chat (never returns canned/local fallback)
  const ChatSchema = z.object({
    prompt: z.string().min(1).max(4000),
    language: z.enum(['ar', 'en']).default('ar'),
    useSearch: z.boolean().default(false),
    history: z
      .array(
        z.object({
          role: z.enum(['user', 'assistant']),
          text: z.string().max(4000),
        })
      )
      .max(8)
      .default([]),
  });

  app.post('/api/atlas/chat', requireAuth, rateLimit(20), async (req, res) => {
    const parsed = ChatSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'نص الرسالة غير صالح.' });
      return;
    }
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'فشل الاتصال: مفتاح نموذج Gemini غير متاح في بيئة الخادم.',
      });
      return;
    }

    const { prompt, language, useSearch, history } = parsed.data;
    try {
      if (useSearch) {
        const searchRes = await runGroundedSearch(prompt, language);
        if (!searchRes.answer) {
          res.status(502).json({
            error: searchRes.error || 'لم يرجع البحث إجابة موثقة.',
            attempts: searchRes.attempts,
          });
          return;
        }
        res.json({
          reply: searchRes.answer,
          sources: searchRes.sources,
          providerUsed: searchRes.providerUsed,
          attempts: searchRes.attempts,
          modelUsed: searchRes.modelUsed,
        });
        return;
      }

      const historyText = history.length
        ? history.map((h) => `${h.role === 'user' ? 'User' : 'Atlas'}: ${h.text}`).join('\n')
        : '';

      const interaction = await ai.interactions.create({
        model: MODEL_NAME,
        system_instruction:
          language === 'ar'
            ? 'أنت أطلس (Atlas)، الوكيل الذكي الرسمي للمشروع. أجب دائماً رداً حقيقياً ودقيقاً بالعربية الواضحة أو اللهجة المصرية المفهومة. ممنوع اختلاق مصادر أو أرقام أو الادعاء بأنك أرسلت إيميلاً أو نفذت عملية خارجية لم تحدث فعلاً.'
            : 'You are Atlas, the official project AI agent. Respond truthfully and clearly. Never fabricate sources, numbers, or claim external actions that did not occur.',
        input: historyText ? `${historyText}\nUser: ${prompt}` : prompt,
        store: false,
      });

      const reply = (interaction.output_text || '').trim();
      if (!reply) {
        res.status(502).json({ error: 'لم يرجع نموذج Gemini أي نص.' });
        return;
      }
      res.json({
        reply,
        sources: [],
        providerUsed: 'gemini_direct',
        attempts: [],
        modelUsed: MODEL_NAME,
      });
    } catch (err) {
      handleGeminiError(err, res);
    }
  });

  // Grounded Search Endpoint: Tavily -> Google Search (Gemini w/ 429 cooldown) -> Wikipedia -> DuckDuckGo
  const SearchSchema = z.object({
    query: z.string().min(2).max(1000),
    language: z.enum(['ar', 'en']).default('ar'),
  });

  app.post('/api/atlas/search', requireAuth, rateLimit(15), async (req, res) => {
    const parsed = SearchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'نص البحث غير صالح.' });
      return;
    }
    const result = await runGroundedSearch(parsed.data.query, parsed.data.language);
    if (!result.answer) {
      res.status(502).json({
        error: result.error || 'تعذر تنفيذ البحث عبر جميع المصادر.',
        attempts: result.attempts,
      });
      return;
    }
    res.json(result);
  });

  // Email Report Endpoint — RESEND ONLY (novaai.digital123s@gmail.com; never fakes success)
  const ReportEmailSchema = z.object({
    actionName: z.string().min(1).max(140),
    subject: z.string().max(180).optional(),
    doingNow: z.string().max(2000).default('—'),
    completed: z.string().max(3000).default('—'),
    remaining: z.string().max(2000).default('—'),
    details: z.string().max(5000).optional(),
    errorReason: z.string().max(2000).optional(),
  });

  app.post('/api/atlas/report-email', requireAuth, rateLimit(30), async (req, res) => {
    const parsed = ReportEmailSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'بيانات التقرير البريدي غير صالحة.' });
      return;
    }
    const result = await sendAtlasEmailReport(parsed.data);
    res.status(result.sent ? 200 : 503).json(result);
  });

  // ATLAS Core Planner
  const PlanRequestSchema = z.object({
    prompt: z.string().min(2).max(4000),
    language: z.enum(['ar', 'en']).default('ar'),
    agents: z
      .array(
        z.object({
          code: z.string().max(64),
          nameAr: z.string().max(120),
          nameEn: z.string().max(120),
        })
      )
      .max(30)
      .default([]),
    recentMemory: z.array(z.string().max(400)).max(8).default([]),
  });

  app.post('/api/atlas/plan', requireAuth, rateLimit(20), async (req, res) => {
    const parsed = PlanRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'بيانات المهمة غير صالحة', details: parsed.error.flatten() });
      return;
    }
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'فشل الاتصال: مفتاح نموذج Gemini غير متاح في بيئة الخادم.',
      });
      return;
    }

    const { prompt, language, agents, recentMemory } = parsed.data;
    const agentCatalog = agents.length
      ? agents.map((a) => `- ${a.code}: ${a.nameAr} / ${a.nameEn}`).join('\n')
      : '- core: أطلس / Atlas\n- research_agent: البحث / Research';

    const memoryText = recentMemory.length
      ? recentMemory.map((m, i) => `${i + 1}. ${m}`).join('\n')
      : 'لا توجد ذاكرة سابقة مرفقة.';

    const systemInstruction = `You are Atlas (أطلس), the central autonomous multi-agent orchestrator.
Rules:
1. Understand Egyptian Arabic, Modern Standard Arabic, and English seamlessly.
2. Output all human-readable fields strictly in ${language === 'ar' ? 'clear, natural Arabic (Egyptian-friendly where suitable)' : 'clear, concise English'}.
3. Never claim you performed an external action, sent a real email, charged money, or accessed a private system you didn't access.
4. Set approvalRequired=true whenever the request involves: publishing content, deleting data, changing prices, sending external messages, contacting customers, financial commitments, purchasing services, activating paid subscriptions, changing account ownership, changing security settings, or irreversible operations.
5. Respect strict zero-cost constraints: never recommend paid APIs, paid hosting, or credit cards.
6. Return strictly valid JSON matching the requested schema.`;

    try {
      const interaction = await ai.interactions.create({
        model: MODEL_NAME,
        system_instruction: systemInstruction,
        input: `Available agents:\n${agentCatalog}\n\nRecent project memory:\n${memoryText}\n\nUser request:\n${prompt}`,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              title: { type: 'string', description: 'Short task title (max 80 chars)' },
              summary: { type: 'string', description: 'Clear plan summary' },
              primaryAgentCode: { type: 'string', description: 'Best agent code from the list' },
              delegatedAgentCodes: {
                type: 'array',
                items: { type: 'string' },
                description: '1 to 4 supporting agent codes',
              },
              priority: {
                type: 'string',
                enum: ['low', 'medium', 'high', 'urgent'],
              },
              approvalRequired: { type: 'boolean' },
              approvalActionType: {
                type: 'string',
                enum: [
                  'publish',
                  'delete',
                  'pricing',
                  'external_message',
                  'customer_contact',
                  'financial',
                  'purchase',
                  'ownership',
                  'security',
                  'irreversible',
                ],
              },
              approvalReason: { type: 'string' },
              riskLevel: {
                type: 'string',
                enum: ['low', 'medium', 'high', 'critical'],
              },
              planSteps: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    stepNumber: { type: 'integer' },
                    title: { type: 'string' },
                    agentCode: { type: 'string' },
                    requiresApproval: { type: 'boolean' },
                  },
                  required: ['stepNumber', 'title', 'agentCode', 'requiresApproval'],
                },
              },
            },
            required: [
              'title',
              'summary',
              'primaryAgentCode',
              'delegatedAgentCodes',
              'priority',
              'approvalRequired',
              'approvalActionType',
              'approvalReason',
              'riskLevel',
              'planSteps',
            ],
          },
        },
      });

      const raw = interaction.output_text?.trim();
      if (!raw) {
        res.status(502).json({ error: 'لم يرجع النموذج خطة قابلة للقراءة.' });
        return;
      }
      const plan = JSON.parse(raw);
      res.json({ plan, modelUsed: MODEL_NAME });
    } catch (err) {
      handleGeminiError(err, res);
    }
  });

  // Specialized Agent Execution (enhanced with real grounded search for research agents)
  const ExecuteStepSchema = z.object({
    agentCode: z.string().min(1).max(64),
    agentName: z.string().min(1).max(120),
    agentSystemPrompt: z.string().min(1).max(3000),
    taskTitle: z.string().min(1).max(200),
    stepTitle: z.string().min(1).max(300),
    originalPrompt: z.string().min(1).max(4000),
    language: z.enum(['ar', 'en']).default('ar'),
  });

  app.post('/api/atlas/execute-step', requireAuth, rateLimit(20), async (req, res) => {
    const parsed = ExecuteStepSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'بيانات تنفيذ الخطوة غير صالحة' });
      return;
    }
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'فشل الاتصال: مفتاح نموذج Gemini غير متاح في بيئة الخادم.',
      });
      return;
    }

    const authHeader = req.headers.authorization || '';
    const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : '';
    const { agentCode, agentName, agentSystemPrompt, taskTitle, stepTitle, originalPrompt, language } =
      parsed.data;
    const traces: ToolExecutionTrace[] = [];

    try {
      const loopRes = await runAgenticExecutionLoop({
        ctx: {
          ai,
          modelName: MODEL_NAME,
          uid: req.user!.uid,
          idToken,
          firebaseConfig: getFirebaseConfigRef(),
          language,
          runSearch: runGroundedSearch,
          traces,
          allowEmailSend: false,
          allowFirestoreWrite: true,
        },
        agentCode,
        agentName,
        agentSystemPrompt,
        userTask: `Task: ${taskTitle}\nAssigned Step: ${stepTitle}\nOriginal Owner Request:\n${originalPrompt}\n\nExecute this step using real tools (web_search, web_browse, http_api_call, file_write, code_run_and_test, firestore_list/create/update) whenever applicable. Request owner approval via request_owner_approval before any sensitive action.`,
        maxTurns: 5,
        allowDelegate: false,
      });

      const failedTools = traces.filter((t) => !t.ok).length;
      const verifiedTools = traces.filter((t) => t.verified).length;
      const strictVerified = Boolean(loopRes.ok && loopRes.verified && (traces.length === 0 || verifiedTools > 0) && failedTools === 0);
      const toolSummary = traces.length > 0 ? traces.map((t) => t.tool).join(', ') : 'gemini_direct';

      if (!loopRes.ok && !loopRes.outputText) {
        res.status(502).json({
          error: loopRes.error || 'فشل تنفيذ الخطوة عبر الوكيل.',
          verified: false,
          traces,
          turnsUsed: loopRes.turnsUsed,
        });
        return;
      }

      res.json({
        outputText: loopRes.outputText.slice(0, 19000),
        checkpoint: strictVerified
          ? `Verified by ${agentName} (${toolSummary}; ${verifiedTools} tool check(s) passed)`
          : `Unverified/partial by ${agentName} (${toolSummary}; pass=${verifiedTools}, fail=${failedTools})`,
        toolUsed: toolSummary,
        verified: strictVerified,
        traces,
        turnsUsed: loopRes.turnsUsed,
        modelUsed: MODEL_NAME,
      });
    } catch (err) {
      handleGeminiError(err, res);
    }
  });

  // Lead Research & Proposal Draft Assistant (evidence-first)
  const LeadResearchSchema = z.object({
    businessName: z.string().min(1).max(200),
    sector: z.string().max(120).default(''),
    region: z.enum(['gulf', 'egypt', 'arab', 'international']),
    country: z.string().max(100).default(''),
    city: z.string().max(100).default(''),
    evidenceNotes: z.string().max(3000).default(''),
    language: z.enum(['ar', 'en']).default('ar'),
  });

  app.post('/api/atlas/lead-research', requireAuth, rateLimit(15), async (req, res) => {
    const parsed = LeadResearchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'بيانات العميل المحتمل غير صالحة' });
      return;
    }
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({ error: 'فشل الاتصال: مفتاح نموذج Gemini غير متاح.' });
      return;
    }

    const { businessName, sector, region, country, city, evidenceNotes, language } = parsed.data;
    const regionDialect =
      region === 'gulf'
        ? 'polite Gulf business Arabic'
        : region === 'egypt'
        ? 'friendly professional Egyptian Arabic'
        : region === 'arab'
        ? 'clear Modern Standard Arabic'
        : 'concise professional English';

    try {
      const interaction = await ai.interactions.create({
        model: MODEL_NAME,
        system_instruction: `You are the Atlas Lead Generation & Sales Draft Agent.
CRITICAL EVIDENCE RULES:
- Do NOT invent phone numbers, emails, website URLs, social media followers, reviews, or problems the business supposedly has.
- Only cite facts present in the owner-supplied "evidenceNotes". If evidenceNotes is empty or thin, give a realistic cautious qualification score (<= 45) and list what public evidence must be verified first.
- All proposals and outreach messages are DRAFTS awaiting owner approval before sending.
- Write the proposal and outreach draft in ${language === 'en' && region === 'international' ? 'professional English' : regionDialect}.`,
        input: `Business: ${businessName}\nSector: ${sector || 'Unspecified'}\nRegion: ${region} / Country: ${country || 'Unspecified'} / City: ${city || 'Unspecified'}\nOwner-provided evidence notes:\n${evidenceNotes || 'None provided yet.'}`,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              score: { type: 'integer' },
              qualificationSummary: { type: 'string' },
              proposalDraft: { type: 'string' },
              draftMessage: { type: 'string' },
            },
            required: ['score', 'qualificationSummary', 'proposalDraft', 'draftMessage'],
          },
        },
      });

      const raw = interaction.output_text?.trim();
      if (!raw) {
        res.status(502).json({ error: 'تعذر توليد مسودة البحث والعرض.' });
        return;
      }
      const data = JSON.parse(raw);
      res.json({
        score: Math.max(0, Math.min(100, Number(data.score) || 30)),
        qualificationSummary: String(data.qualificationSummary || '').slice(0, 2500),
        proposalDraft: String(data.proposalDraft || '').slice(0, 9500),
        draftMessage: String(data.draftMessage || '').slice(0, 3500),
        modelUsed: MODEL_NAME,
      });
    } catch (err) {
      handleGeminiError(err, res);
    }
  });

  // Business & Digital Service Modules (A-G)
  const ServiceModuleSchema = z.object({
    moduleKey: z.enum([
      'business_automation',
      'content_publishing',
      'audio_language',
      'education_knowledge',
      'creative_design',
      'research_specialist',
      'personal_assistant',
    ]),
    title: z.string().min(1).max(200),
    inputPrompt: z.string().min(2).max(4000),
    language: z.enum(['ar', 'en']).default('ar'),
  });

  const MODULE_PROMPTS: Record<string, string> = {
    business_automation:
      'Focus on practical shop/business automation: virtual receptionist scripts, WhatsApp reply templates (drafts), appointment flows, CRM follow-ups, and invoice/debt tracking templates.',
    content_publishing:
      'Focus on text content creation, social media calendars, seasonal campaigns (Ramadan, Eid, sports, events), non-video text/audio workflows, and repurposing plans.',
    audio_language:
      'Focus on audiobook chapter scripts, Egyptian Arabic narration scripts, podcast outlines, accurate translation, meeting summary formatting, spoken menus, and accessibility descriptions.',
    education_knowledge:
      'Focus on Egyptian curriculum explanations, practice questions, exam revision sheets, language learning exercises, interview/sales training, and explaining official documents in simple Egyptian Arabic.',
    creative_design:
      'Focus on visual identity briefs, logo direction, digital template outlines, Arabic comic/manga storyboards, room planning concepts, digital invitations, and illustrated story scripts.',
    research_specialist:
      'Focus on structured decision analysis, job/tender checklist research, real estate qualification frameworks, market simulation scenarios, sports/agricultural guidance, and trend radar templates.',
    personal_assistant:
      'Focus on polite response drafts, daily task prioritization, habit tracking routines, family/personal archive indexing, and non-medical friendly reminders for seniors.',
  };

  app.post('/api/atlas/service-module', requireAuth, rateLimit(20), async (req, res) => {
    const parsed = ServiceModuleSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'بيانات الخدمة غير صالحة' });
      return;
    }
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({ error: 'فشل الاتصال: مفتاح نموذج Gemini غير متاح.' });
      return;
    }

    const { moduleKey, title, inputPrompt, language } = parsed.data;
    try {
      const interaction = await ai.interactions.create({
        model: MODEL_NAME,
        system_instruction: `You are an Atlas specialized service module.\n${MODULE_PROMPTS[moduleKey]}\nRules:\n- Respond in ${language === 'ar' ? 'clear, natural Arabic (Egyptian Arabic friendly)' : 'clear English'}.\n- Do not claim external publishing or medical/legal certification.\n- Mark publishable posts/messages as DRAFT requiring owner approval.\n- Favor zero-cost open-source execution steps.`,
        input: `Title: ${title}\nRequest:\n${inputPrompt}`,
        store: false,
      });

      const outputText = (interaction.output_text || '').trim();
      if (!outputText) {
        res.status(502).json({ error: 'لم يتم توليد مخرجات من Gemini.' });
        return;
      }
      res.json({ outputText: outputText.slice(0, 19000), modelUsed: MODEL_NAME });
    } catch (err) {
      handleGeminiError(err, res);
    }
  });

  // === Virtual Avatars Studio (Zero-Cost Mode enforced; Free-Tier Gemini + local Canvas/WebM) ===
  app.get('/api/avatars/presets', (_req, res) => {
    res.json({
      zeroCostMode: ZERO_COST_MODE,
      paidImageModelEnabled: !ZERO_COST_MODE,
      paidVideoModelEnabled: !ZERO_COST_MODE,
      freeEngines: {
        scriptModel: 'gemini-helium',
        ttsSingleModel: 'gemini-3.8-flash-lite-tts',
        ttsMultiModel: 'gemini-3.8-flash-tts',
        voiceAnalyzeModel: 'gemini-3.5-transcribe',
        composer: 'browser-canvas2d-mediarecorder-webm',
        cartoonFilter: 'browser-cel-shading-sobel',
        subtitles: 'local-srt-vtt-burned-in',
        speechFallback: 'browser-web-speech-api',
      },
      voices: AVATAR_VOICE_PRESETS,
      languages: AVATAR_LANGUAGES,
    });
  });

  const AvatarScriptSchema = z.object({
    topic: z.string().min(2).max(1500),
    sceneType: z.string().min(1).max(60),
    languageCode: z.string().min(2).max(16).default('ar-EG'),
    characters: z
      .array(
        z.object({
          name: z.string().min(1).max(60),
          role: z.string().max(100).default('مقدم'),
          outfit: z.string().max(60).default('suit'),
        })
      )
      .min(1)
      .max(4),
    durationTargetSec: z.number().min(8).max(45).default(20),
    productName: z.string().max(140).optional(),
    locationLabel: z.string().max(140).optional(),
    customTone: z.string().max(240).optional(),
  });

  app.post('/api/avatars/script', requireAuth, rateLimit(15), async (req, res) => {
    const parsed = AvatarScriptSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: 'بيانات توليد السيناريو غير صالحة.' });
      return;
    }
    const result = await generateAvatarScript(ai, parsed.data);
    res.status(result.ok ? 200 : result.httpStatus).json(result);
  });

  const AvatarSubtitlesSchema = z.object({
    lines: z
      .array(
        z.object({
          speaker: z.string().max(60),
          text: z.string().min(1).max(1000),
          style: z.string().max(200).optional(),
        })
      )
      .min(1)
      .max(30),
  });

  app.post('/api/avatars/subtitles', requireAuth, rateLimit(25), (req, res) => {
    const parsed = AvatarSubtitlesSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: 'بيانات سطور الترجمة غير صالحة.' });
      return;
    }
    const timed = buildTimedSubtitles(parsed.data.lines);
    res.json({ ok: true, httpStatus: 200, ...timed });
  });

  const AvatarAnalyzeVoiceSchema = z.object({
    audioBase64: z.string().min(100).max(10_000_000),
    mimeType: z.string().min(5).max(80).default('audio/webm'),
    consentConfirmed: z.boolean().refine((v) => v === true, {
      message: 'يجب تأكيد الموافقة الصريحة على تحليل عينة الصوت.',
    }),
  });

  app.post('/api/avatars/analyze-voice', requireAuth, rateLimit(10), async (req, res) => {
    const parsed = AvatarAnalyzeVoiceSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: 'عينة الصوت أو تأكيد الموافقة غير مكتمل.' });
      return;
    }
    const result = await analyzeVoiceSample({
      audioBase64: parsed.data.audioBase64,
      mimeType: parsed.data.mimeType,
    });
    res.status(result.ok ? 200 : result.httpStatus).json(result);
  });

  const AvatarTtsSchema = z.object({
    languageCode: z.string().min(2).max(16).default('ar-EG'),
    lines: z
      .array(
        z.object({
          speaker: z.string().min(1).max(60),
          text: z.string().min(1).max(1200),
          voice: z.string().min(1).max(40).default('Puck'),
          style: z.string().max(260).optional(),
        })
      )
      .min(1)
      .max(20),
    clonedVoiceStyle: z.string().max(300).optional(),
  });

  app.post('/api/avatars/tts', requireAuth, rateLimit(12), async (req, res) => {
    const parsed = AvatarTtsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: 'بيانات تحويل النص إلى صوت غير صالحة.' });
      return;
    }
    const result = await synthesizeAvatarSpeech(parsed.data);
    res.status(result.ok ? 200 : result.httpStatus).json(result);
  });

  const AvatarImageSchema = z.object({
    mode: z.enum([
      'realistic_twin',
      'cartoon_twin',
      'outfit_swap',
      'scene_placement',
      'product_in_hand',
      'try_on_accessories',
      'hair_makeup',
    ]),
    prompt: z.string().min(2).max(2000),
    aspectRatio: z.enum(['16:9', '9:16', '1:1', '3:4', '4:3']).default('16:9'),
    referenceImages: z
      .array(
        z.object({
          data: z.string().min(10).max(8_000_000),
          mimeType: z.string().min(5).max(80),
        })
      )
      .max(3)
      .default([]),
  });

  app.post('/api/avatars/generate-image', requireAuth, rateLimit(8), async (req, res) => {
    const parsed = AvatarImageSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: 'بيانات طلب الصورة غير صالحة.' });
      return;
    }
    const result = await generateAvatarImage(ai, parsed.data);
    res.status(result.ok ? 200 : result.httpStatus).json(result);
  });

  const AvatarVideoSchema = z.object({
    prompt: z.string().min(2).max(2000),
    aspectRatio: z.enum(['16:9', '9:16']).default('16:9'),
    durationSec: z.number().min(3).max(15).default(6),
    resolution: z.enum(['360p', '720p']).default('360p'),
    avatarImage: z
      .object({
        data: z.string().min(10).max(8_000_000),
        mimeType: z.string().min(5).max(80),
      })
      .optional(),
  });

  app.post('/api/avatars/generate-video', requireAuth, rateLimit(4), async (req, res) => {
    const parsed = AvatarVideoSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: 'بيانات طلب الفيديو غير صالحة.' });
      return;
    }
    const result = await generateAvatarVideo(parsed.data);
    res.status(result.ok ? 200 : result.httpStatus).json(result);
  });

  // Safe allowlisted source-code export bundle
  const ALLOWED_EXPORT_FILES = [
    'package.json',
    'tsconfig.json',
    'vite.config.ts',
    'index.html',
    'metadata.json',
    'firebase-blueprint.json',
    'firestore.rules',
    'security_spec.md',
    'eslint.config.mjs',
    '.env.example',
    'public/manifest.webmanifest',
    'server.ts',
    'server/atlasTools.ts',
    'server/atlasAgentEngine.ts',
    'server/avatarStudio.ts',
    'src/main.tsx',
    'src/index.css',
    'src/App.tsx',
    'src/types.ts',
    'src/firebase.ts',
    'src/lib/i18n.ts',
    'src/lib/constants.ts',
    'src/lib/validation.ts',
    'src/lib/docsData.ts',
    'src/lib/dbService.ts',
    'src/lib/avatarComposer.ts',
    'src/components/ShellLayout.tsx',
    'src/components/DashboardView.tsx',
    'src/components/CoreChatView.tsx',
    'src/components/DigitalHandsView.tsx',
    'src/components/VirtualAvatarsView.tsx',
    'src/components/AgentsView.tsx',
    'src/components/ApprovalsView.tsx',
    'src/components/CrmView.tsx',
    'src/components/ServicesView.tsx',
    'src/components/KnowledgeFilesView.tsx',
    'src/components/MonitoringView.tsx',
    'src/components/DocsExportView.tsx',
    'src/components/ErrorBoundary.tsx',
  ];

  app.get('/api/export/source-bundle', requireAuth, rateLimit(6), (req, res) => {
    const baseDir = path.resolve(process.cwd());
    const files: Record<string, string> = {};
    for (const relPath of ALLOWED_EXPORT_FILES) {
      const resolved = path.resolve(baseDir, relPath);
      if (!resolved.startsWith(baseDir + path.sep)) {
        continue;
      }
      if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
        files[relPath] = fs.readFileSync(resolved, 'utf8');
      }
    }
    const payload = {
      exportedAt: new Date().toISOString(),
      project: 'ATLAS AI — أطلس',
      centralOwnerEmail: CENTRAL_REPORT_EMAIL,
      exportedBy: req.user?.email || '',
      excludedForSecurity: ['.env', '.env.local', 'node_modules', 'dist', '.git', 'secrets'],
      fileCount: Object.keys(files).length,
      files,
    };
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="atlas-source-bundle.json"');
    res.send(JSON.stringify(payload, null, 2));
  });

  registerComputerRoutes(app, {
    requireAuth,
    rateLimit,
    ai: ai as unknown as ComputerModelClient,
    modelName: MODEL_NAME,
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Atlas server listening on http://localhost:${PORT}`);
    setTimeout(() => {
      void executeDiagnostics(false).catch((err) => {
        console.error('Boot self-diagnostics error:', err instanceof Error ? err.message : String(err));
      });
    }, 800);
  });
}

createApp().catch((err) => {
  console.error('Failed to start Atlas server:', err);
  process.exit(1);
});
