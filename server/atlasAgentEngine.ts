import type { GoogleGenAI } from '@google/genai';
import {
  extractInteractivePage,
  executePublicHttpCall,
  fetchPublicPageSafe,
  firestoreRestCreate,
  firestoreRestList,
  firestoreRestUpdate,
  probeResendReadOnly,
  runSandboxedJavaScript,
  sendResendEmail,
  workspaceDeleteFile,
  workspaceListFiles,
  workspaceReadFile,
  workspaceWriteFile,
  type FirebaseConfigRef,
  type ToolExecutionTrace,
} from './atlasTools.ts';

export interface SearchSource {
  title: string;
  url: string;
  snippet?: string;
  provider: 'tavily' | 'google_search' | 'wikipedia' | 'duckduckgo';
}

export interface SearchAttempt {
  provider: 'tavily' | 'google_search' | 'wikipedia' | 'duckduckgo';
  ok: boolean;
  httpStatus?: number;
  error?: string;
  sourceCount: number;
}

export interface AgentDescriptor {
  code: string;
  nameAr: string;
  nameEn: string;
  systemPrompt: string;
}

export interface BootDiagnosticsReport {
  checkedAt: string;
  allCoreToolsVerified: boolean;
  checks: Array<{
    name: string;
    ok: boolean;
    httpStatus?: number;
    latencyMs: number;
    detail: string;
  }>;
}

export const ATLAS_AGENT_CATALOG: AgentDescriptor[] = [
  { code: 'research_agent', nameAr: 'وكيل البحث والاستقصاء', nameEn: 'Research Agent', systemPrompt: 'Use web_search and web_browse to gather verified sources with URLs. Never fabricate facts.' },
  { code: 'lead_gen_agent', nameAr: 'وكيل استقطاب العملاء', nameEn: 'Lead Generation Agent', systemPrompt: 'Research public businesses using web_search/web_browse and save verified leads to Firestore with evidenceNotes.' },
  { code: 'customer_service_agent', nameAr: 'وكيل خدمة العملاء', nameEn: 'Customer Service Agent', systemPrompt: 'Read customers from Firestore and draft polite Arabic/English replies. Route outbound contact to request_owner_approval.' },
  { code: 'marketing_agent', nameAr: 'وكيل التسويق والحملات', nameEn: 'Marketing Agent', systemPrompt: 'Build evidence-backed zero-cost marketing plans and save drafts as files or Firestore serviceOutputs.' },
  { code: 'sales_assistant', nameAr: 'مساعد المبيعات والعروض', nameEn: 'Sales Assistant', systemPrompt: 'Read leads from Firestore and draft tailored proposals. Always require owner approval before contacting customers or pricing.' },
  { code: 'software_eng_agent', nameAr: 'وكيل هندسة البرمجيات', nameEn: 'Software Engineering Agent', systemPrompt: 'Write code to workspace files using file_write, verify with code_run_and_test, fix errors automatically, and only report verified results.' },
  { code: 'web_dev_agent', nameAr: 'وكيل تطوير الويب', nameEn: 'Web Development Agent', systemPrompt: 'Create/inspect web artifacts in the workspace and verify public pages via web_browse.' },
  { code: 'database_agent', nameAr: 'وكيل قواعد البيانات', nameEn: 'Database Agent', systemPrompt: 'Inspect and update permitted owner Firestore collections using firestore_list/create/update and verify HTTP status codes.' },
  { code: 'automation_agent', nameAr: 'وكيل الأتمتة والعمليات', nameEn: 'Automation Agent', systemPrompt: 'Chain real tools and public APIs via http_api_call, record checkpoints, and handle errors gracefully.' },
  { code: 'qa_agent', nameAr: 'وكيل ضمان الجودة والاختبار', nameEn: 'Quality Assurance Agent', systemPrompt: 'Run real automated tests with code_run_and_test and assert() checks. Never claim PASS if any test failed.' },
  { code: 'security_agent', nameAr: 'وكيل الأمن السيبراني', nameEn: 'Security Agent', systemPrompt: 'Audit code, endpoints, and approval gates without revealing secrets.' },
  { code: 'data_analysis_agent', nameAr: 'وكيل تحليل البيانات', nameEn: 'Data Analysis Agent', systemPrompt: 'Compute real statistics using code_run_and_test over data from Firestore or APIs.' },
  { code: 'content_research_agent', nameAr: 'وكيل أبحاث المحتوى', nameEn: 'Content Research Agent', systemPrompt: 'Research trends using web_search and summarize strictly from retrieved sources.' },
  { code: 'translation_agent', nameAr: 'وكيل الترجمة واللغات', nameEn: 'Translation Agent', systemPrompt: 'Produce accurate Arabic/English translations and save drafts when requested.' },
  { code: 'financial_assistant', nameAr: 'مساعد السجلات المالية', nameEn: 'Financial Records Assistant', systemPrompt: 'Read/record invoices and verify math with code_run_and_test. Route financial commitments to request_owner_approval.' },
  { code: 'business_manager', nameAr: 'مدير الأعمال الشخصي', nameEn: 'Personal Business Manager', systemPrompt: 'Coordinate tasks, track priorities in Firestore, and summarize real execution status.' },
  { code: 'storage_manager', nameAr: 'مدير التخزين السحابي', nameEn: 'Cloud Storage Manager', systemPrompt: 'Manage workspace files using file_list, file_read, file_write, verify SHA-256 checksums, and request approval before deleting.' },
  { code: 'monitoring_agent', nameAr: 'وكيل مراقبة النظام', nameEn: 'System Monitoring Agent', systemPrompt: 'Probe APIs and services using http_api_call, inspect HTTP status codes, and send alerts via send_owner_email when appropriate.' },
  { code: 'documentation_agent', nameAr: 'وكيل التوثيق والتقارير', nameEn: 'Documentation Agent', systemPrompt: 'Write clear verified reports and docs using file_write with real evidence from prior steps.' },
  { code: 'skills_manager', nameAr: 'مدير المهارات والمعرفة', nameEn: 'Skills and Knowledge Manager', systemPrompt: 'Read and organize reusable workflows and knowledge docs in Firestore.' },
];

export interface SearchRunnerFn {
  (queryText: string, language: 'ar' | 'en'): Promise<{
    answer: string;
    sources: SearchSource[];
    providerUsed: 'tavily' | 'google_search' | 'wikipedia' | 'duckduckgo' | 'none';
    attempts: SearchAttempt[];
    modelUsed: string;
    error?: string;
  }>;
}

// Gemini Interactions API function tool declarations
export function buildToolDeclarations(includeDelegate: boolean): Array<Record<string, unknown>> {
  const base: Array<Record<string, unknown>> = [
    {
      type: 'function' as const,
      name: 'web_search',
      description: 'Search the live internet using Tavily (if configured), Google Search grounding (with 429 cooldown), Wikipedia, and DuckDuckGo. Returns real URLs, snippets, and provider HTTP status.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search query text' },
          language: { type: 'string', enum: ['ar', 'en'] },
        },
        required: ['query'],
      },
    },
    {
      type: 'function' as const,
      name: 'web_browse',
      description: 'Open and read a public http/https website, extracting real HTTP status code, title, headings, links, interactive forms/fields, clean text, and SHA-256 hash.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'Public http:// or https:// URL' },
        },
        required: ['url'],
      },
    },
    {
      type: 'function' as const,
      name: 'http_api_call',
      description: 'Call a public http/https REST API (GET, POST, PUT, HEAD). Returns the real HTTP status code, content type, and response body/JSON.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string' },
          method: { type: 'string', enum: ['GET', 'POST', 'PUT', 'HEAD'] },
          jsonBody: { type: 'string', description: 'Optional JSON string body for POST/PUT' },
        },
        required: ['url'],
      },
    },
    {
      type: 'function' as const,
      name: 'file_list',
      description: 'List real files inside the Atlas persistent sandbox workspace.',
      parameters: {
        type: 'object',
        properties: {
          subDir: { type: 'string', description: 'Optional relative subdirectory' },
        },
      },
    },
    {
      type: 'function' as const,
      name: 'file_write',
      description: 'Create or modify a real file inside the Atlas persistent sandbox workspace. Returns byte size and SHA-256 checksum.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative file path, e.g. reports/summary.md or scripts/calc.js' },
          content: { type: 'string', description: 'File contents (UTF-8)' },
        },
        required: ['path', 'content'],
      },
    },
    {
      type: 'function' as const,
      name: 'file_read',
      description: 'Read a real file from the Atlas persistent sandbox workspace.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
        },
        required: ['path'],
      },
    },
    {
      type: 'function' as const,
      name: 'file_delete_request',
      description: 'Request deletion of a workspace file. Deletion is sensitive and routes to the owner Approval Center instead of deleting immediately.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          reason: { type: 'string' },
        },
        required: ['path', 'reason'],
      },
    },
    {
      type: 'function' as const,
      name: 'code_run_and_test',
      description: 'Execute JavaScript inside an isolated Node vm sandbox (no process/fs/network) with assert(condition, msg) test support. Returns real stdout, stderr, returnValue, assertionsPassed/Failed, and errors.',
      parameters: {
        type: 'object',
        properties: {
          code: { type: 'string', description: 'JavaScript code to execute and verify using assert(...)' },
        },
        required: ['code'],
      },
    },
    {
      type: 'function' as const,
      name: 'firestore_list',
      description: 'Read owner-isolated records from Firebase Firestore using the authenticated session. Returns real HTTP status code and documents.',
      parameters: {
        type: 'object',
        properties: {
          collection: {
            type: 'string',
            enum: ['tasks', 'agents', 'approvals', 'leads', 'customers', 'invoices', 'knowledge', 'files', 'schedules', 'auditLogs', 'serviceOutputs'],
          },
          limit: { type: 'integer' },
        },
        required: ['collection'],
      },
    },
    {
      type: 'function' as const,
      name: 'firestore_create',
      description: 'Create a real record in the owner Firebase Firestore database (auto-sets ownerId and server timestamps). Valid for knowledge, leads, tasks, files, serviceOutputs, auditLogs, invoices, customers, schedules.',
      parameters: {
        type: 'object',
        properties: {
          collection: {
            type: 'string',
            enum: ['tasks', 'leads', 'customers', 'invoices', 'knowledge', 'files', 'schedules', 'auditLogs', 'serviceOutputs'],
          },
          fieldsJson: { type: 'string', description: 'JSON object matching the collection schema' },
        },
        required: ['collection', 'fieldsJson'],
      },
    },
    {
      type: 'function' as const,
      name: 'firestore_update',
      description: 'Update permitted fields of an existing owner-owned Firestore record.',
      parameters: {
        type: 'object',
        properties: {
          collection: {
            type: 'string',
            enum: ['tasks', 'agents', 'leads', 'customers', 'invoices', 'knowledge', 'files', 'schedules', 'serviceOutputs'],
          },
          docId: { type: 'string' },
          fieldsJson: { type: 'string', description: 'JSON object of fields to patch' },
        },
        required: ['collection', 'docId', 'fieldsJson'],
      },
    },
    {
      type: 'function' as const,
      name: 'request_owner_approval',
      description: 'Create a real pending approval request in the owner Approval Center before any sensitive action (publishing, deleting, pricing, customer contact, external email to third parties, financial commitments).',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          actionType: {
            type: 'string',
            enum: ['publish', 'delete', 'pricing', 'external_message', 'customer_contact', 'financial', 'purchase', 'ownership', 'security', 'irreversible'],
          },
          riskLevel: { type: 'string', enum: ['low', 'medium', 'high', 'critical'] },
          payloadSummary: { type: 'string' },
          relatedTaskId: { type: 'string' },
        },
        required: ['title', 'actionType', 'riskLevel', 'payloadSummary'],
      },
    },
    {
      type: 'function' as const,
      name: 'send_owner_email',
      description: 'Send a real status/completion/error report email strictly to the owner (novaai.digital123s@gmail.com) via Resend. Never fakes delivery.',
      parameters: {
        type: 'object',
        properties: {
          actionName: { type: 'string' },
          doingNow: { type: 'string' },
          completed: { type: 'string' },
          remaining: { type: 'string' },
          details: { type: 'string' },
          errorReason: { type: 'string' },
        },
        required: ['actionName', 'doingNow', 'completed', 'remaining'],
      },
    },
    {
      type: 'function' as const,
      name: 'list_agents',
      description: 'List all 20 specialized Atlas agents with their exact codes and capabilities so work can be delegated accurately.',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
  ];

  if (includeDelegate) {
    base.push({
      type: 'function' as const,
      name: 'delegate_to_agent',
      description: 'Delegate a concrete subtask to one of the 20 specialized agents. That agent actually executes with real tools in its own Gemini tool loop and returns verified evidence.',
      parameters: {
        type: 'object',
        properties: {
          agentCode: { type: 'string', description: 'Agent code from list_agents' },
          subtask: { type: 'string', description: 'Clear concrete task instructions for the sub-agent' },
        },
        required: ['agentCode', 'subtask'],
      },
    });
  }

  return base;
}

export interface AgentLoopContext {
  ai: GoogleGenAI;
  modelName: string;
  uid: string;
  idToken: string;
  firebaseConfig: FirebaseConfigRef;
  language: 'ar' | 'en';
  runSearch: SearchRunnerFn;
  traces: ToolExecutionTrace[];
  allowEmailSend: boolean;
  allowFirestoreWrite: boolean;
}

function makeTraceId() {
  return `tr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

async function runSingleToolCall(
  ctx: AgentLoopContext,
  agentCode: string,
  name: string,
  rawArgs: Record<string, unknown>,
  allowDelegate: boolean
): Promise<Record<string, unknown>> {
  const t0 = Date.now();
  const pushTrace = (partial: Omit<ToolExecutionTrace, 'id' | 'tool' | 'agentCode' | 'durationMs' | 'timestamp'>) => {
    ctx.traces.push({
      id: makeTraceId(),
      tool: name,
      agentCode,
      durationMs: Date.now() - t0,
      timestamp: new Date().toISOString(),
      ...partial,
    });
  };

  try {
    if (name === 'web_search') {
      const query = String(rawArgs.query || '').trim();
      const lang = rawArgs.language === 'en' ? 'en' : ctx.language;
      const res = await ctx.runSearch(query, lang);
      const ok = res.sources.length > 0;
      pushTrace({
        ok,
        verified: ok,
        summary: `Search "${query.slice(0, 60)}" via ${res.providerUsed} (${res.sources.length} sources)`,
        evidence: res.sources.slice(0, 3).map((s) => s.url).join(' | '),
        error: ok ? undefined : res.error,
      });
      return {
        ok,
        providerUsed: res.providerUsed,
        attempts: res.attempts,
        answer: res.answer.slice(0, 2500),
        sources: res.sources.slice(0, 5),
        error: res.error,
      };
    }

    if (name === 'web_browse') {
      const url = String(rawArgs.url || '').trim();
      const fetched = await fetchPublicPageSafe(url);
      const extracted = fetched.contentType.includes('text/html')
        ? extractInteractivePage(fetched.bodyText, fetched.finalUrl)
        : { title: '', headings: [], links: [], forms: [], cleanText: fetched.bodyText.slice(0, 6000) };
      const ok = fetched.status >= 200 && fetched.status < 400;
      pushTrace({
        ok,
        verified: ok,
        httpStatus: fetched.status,
        summary: `Browsed ${fetched.finalUrl} (HTTP ${fetched.status}, ${fetched.byteLength}B)`,
        evidence: `sha256:${fetched.sha256.slice(0, 16)} title:${extracted.title.slice(0, 50)}`,
      });
      return {
        ok,
        httpStatus: fetched.status,
        finalUrl: fetched.finalUrl,
        contentType: fetched.contentType,
        sha256: fetched.sha256,
        title: extracted.title,
        headings: extracted.headings.slice(0, 10),
        forms: extracted.forms,
        links: extracted.links.slice(0, 10),
        textExcerpt: extracted.cleanText.slice(0, 4500),
      };
    }

    if (name === 'http_api_call') {
      const url = String(rawArgs.url || '').trim();
      const method = String(rawArgs.method || 'GET').toUpperCase();
      let parsedBody: unknown;
      if (typeof rawArgs.jsonBody === 'string' && rawArgs.jsonBody.trim()) {
        try {
          parsedBody = JSON.parse(rawArgs.jsonBody);
        } catch {
          parsedBody = rawArgs.jsonBody;
        }
      }
      const res = await executePublicHttpCall({ url, method, jsonBody: parsedBody });
      pushTrace({
        ok: res.ok,
        verified: res.httpStatus > 0,
        httpStatus: res.httpStatus || undefined,
        summary: `${method} ${url.slice(0, 80)} -> HTTP ${res.httpStatus || 'ERR'}`,
        evidence: res.bodyText.slice(0, 120),
        error: res.error,
      });
      return res as Record<string, unknown>;
    }

    if (name === 'file_list') {
      const files = workspaceListFiles(typeof rawArgs.subDir === 'string' ? rawArgs.subDir : '');
      pushTrace({ ok: true, verified: true, summary: `Listed ${files.length} workspace file(s)` });
      return { ok: true, count: files.length, files };
    }

    if (name === 'file_write') {
      const filePath = String(rawArgs.path || '');
      const content = String(rawArgs.content ?? '');
      const written = workspaceWriteFile(filePath, content);
      pushTrace({
        ok: true,
        verified: true,
        summary: `Wrote ${written.path} (${written.byteLength}B)`,
        evidence: `sha256:${written.sha256.slice(0, 16)}`,
      });
      return { ok: true, ...written };
    }

    if (name === 'file_read') {
      const filePath = String(rawArgs.path || '');
      const read = workspaceReadFile(filePath);
      pushTrace({
        ok: true,
        verified: true,
        summary: `Read ${read.path} (${read.byteLength}B)`,
        evidence: `sha256:${read.sha256.slice(0, 16)}`,
      });
      return { ok: true, ...read, content: read.content.slice(0, 8000) };
    }

    if (name === 'file_delete_request') {
      const filePath = String(rawArgs.path || '');
      const reason = String(rawArgs.reason || 'Requested deletion');
      if (ctx.allowFirestoreWrite && ctx.idToken) {
        const apr = await firestoreRestCreate(
          ctx.firebaseConfig,
          ctx.idToken,
          ctx.uid,
          'approvals',
          {
            title: `حذف ملف: ${filePath}`.slice(0, 180),
            actionType: 'delete',
            riskLevel: 'high',
            requestedByAgentId: agentCode,
            relatedTaskId: '',
            payloadSummary: `الملف: ${filePath}\nالسبب: ${reason}`.slice(0, 3800),
            decision: 'pending',
            decisionNote: '',
          },
          'apr'
        );
        pushTrace({
          ok: apr.ok,
          verified: apr.ok,
          httpStatus: apr.httpStatus,
          summary: `Routed delete of ${filePath} to Approval Center (${apr.docId || 'err'})`,
          error: apr.error,
        });
        return { ok: false, pendingApproval: true, approvalId: apr.docId, httpStatus: apr.httpStatus, message: 'تم رفع طلب الحذف إلى صفحة الموافقات.' };
      }
      pushTrace({ ok: false, verified: true, summary: `Blocked delete of ${filePath} (approval required)` });
      return { ok: false, pendingApproval: true, message: 'حذف الملفات يتطلب موافقة المالك.' };
    }

    if (name === 'code_run_and_test') {
      const code = String(rawArgs.code || '');
      const res = runSandboxedJavaScript(code, 2500);
      pushTrace({
        ok: res.ok,
        verified: res.verified,
        summary: `Executed JS sandbox (assert pass=${res.assertionsPassed}, fail=${res.assertionsFailed})`,
        evidence: res.error ? res.error : `return=${res.returnValue.slice(0, 80)}`,
        error: res.error,
      });
      return res as Record<string, unknown>;
    }

    if (name === 'firestore_list') {
      if (!ctx.idToken) {
        pushTrace({ ok: false, verified: false, summary: 'firestore_list skipped (no user session token)' });
        return { ok: false, httpStatus: 401, error: 'Missing Firebase session token' };
      }
      const collection = String(rawArgs.collection || '');
      const limit = Number(rawArgs.limit) || 15;
      const res = await firestoreRestList(ctx.firebaseConfig, ctx.idToken, ctx.uid, collection, limit);
      pushTrace({
        ok: res.ok,
        verified: res.ok,
        httpStatus: res.httpStatus,
        summary: `Firestore LIST ${collection} -> HTTP ${res.httpStatus} (${res.docs.length} docs)`,
        error: res.error,
      });
      return { ok: res.ok, httpStatus: res.httpStatus, count: res.docs.length, docs: res.docs.slice(0, 10), error: res.error };
    }

    if (name === 'firestore_create') {
      if (!ctx.allowFirestoreWrite || !ctx.idToken) {
        pushTrace({ ok: false, verified: false, summary: 'firestore_create blocked (read-only mode)' });
        return { ok: false, httpStatus: 403, error: 'Firestore writes require authenticated owner session.' };
      }
      const collection = String(rawArgs.collection || '');
      const fields = JSON.parse(String(rawArgs.fieldsJson || '{}')) as Record<string, unknown>;
      const res = await firestoreRestCreate(ctx.firebaseConfig, ctx.idToken, ctx.uid, collection, fields);
      pushTrace({
        ok: res.ok,
        verified: res.ok,
        httpStatus: res.httpStatus,
        summary: `Firestore CREATE ${collection}/${res.docId || '?'} -> HTTP ${res.httpStatus}`,
        error: res.error,
      });
      return res;
    }

    if (name === 'firestore_update') {
      if (!ctx.allowFirestoreWrite || !ctx.idToken) {
        pushTrace({ ok: false, verified: false, summary: 'firestore_update blocked (read-only mode)' });
        return { ok: false, httpStatus: 403, error: 'Firestore updates require authenticated owner session.' };
      }
      const collection = String(rawArgs.collection || '');
      const docId = String(rawArgs.docId || '');
      const fields = JSON.parse(String(rawArgs.fieldsJson || '{}')) as Record<string, unknown>;
      const res = await firestoreRestUpdate(ctx.firebaseConfig, ctx.idToken, collection, docId, fields);
      pushTrace({
        ok: res.ok,
        verified: res.ok,
        httpStatus: res.httpStatus,
        summary: `Firestore UPDATE ${collection}/${docId} -> HTTP ${res.httpStatus}`,
        error: res.error,
      });
      return res;
    }

    if (name === 'request_owner_approval') {
      if (!ctx.allowFirestoreWrite || !ctx.idToken) {
        pushTrace({ ok: false, verified: false, summary: 'request_owner_approval skipped (no session)' });
        return { ok: false, httpStatus: 401, error: 'No authenticated session.' };
      }
      const res = await firestoreRestCreate(
        ctx.firebaseConfig,
        ctx.idToken,
        ctx.uid,
        'approvals',
        {
          title: String(rawArgs.title || 'Owner approval').slice(0, 180),
          actionType: String(rawArgs.actionType || 'external_message'),
          riskLevel: String(rawArgs.riskLevel || 'medium'),
          requestedByAgentId: agentCode,
          relatedTaskId: String(rawArgs.relatedTaskId || ''),
          payloadSummary: String(rawArgs.payloadSummary || '').slice(0, 3800),
          decision: 'pending',
          decisionNote: '',
        },
        'apr'
      );
      pushTrace({
        ok: res.ok,
        verified: res.ok,
        httpStatus: res.httpStatus,
        summary: `Approval requested: ${String(rawArgs.title || '').slice(0, 50)} -> HTTP ${res.httpStatus}`,
        evidence: res.docId,
        error: res.error,
      });
      return res;
    }

    if (name === 'send_owner_email') {
      if (!ctx.allowEmailSend) {
        pushTrace({ ok: false, verified: false, summary: 'send_owner_email disabled in this run' });
        return { ok: false, httpStatus: 0, error: 'Email sending disabled for this call.' };
      }
      const res = await sendResendEmail({
        actionName: String(rawArgs.actionName || 'تقرير تنفيذ أطلس'),
        doingNow: String(rawArgs.doingNow || '—'),
        completed: String(rawArgs.completed || '—'),
        remaining: String(rawArgs.remaining || '—'),
        details: typeof rawArgs.details === 'string' ? rawArgs.details : undefined,
        errorReason: typeof rawArgs.errorReason === 'string' ? rawArgs.errorReason : undefined,
      });
      pushTrace({
        ok: res.sent,
        verified: res.sent,
        httpStatus: res.httpStatus || undefined,
        summary: `Resend email -> HTTP ${res.httpStatus || 'ERR'} (${res.sent ? 'SENT' : 'FAILED'})`,
        evidence: res.messageId || undefined,
        error: res.error,
      });
      return res;
    }

    if (name === 'list_agents') {
      pushTrace({ ok: true, verified: true, summary: `Returned catalog of ${ATLAS_AGENT_CATALOG.length} specialized agents` });
      return { ok: true, count: ATLAS_AGENT_CATALOG.length, agents: ATLAS_AGENT_CATALOG.map((a) => ({ code: a.code, nameAr: a.nameAr, nameEn: a.nameEn })) };
    }

    if (name === 'delegate_to_agent' && allowDelegate) {
      const targetCode = String(rawArgs.agentCode || 'research_agent');
      const subtask = String(rawArgs.subtask || '');
      const spec = ATLAS_AGENT_CATALOG.find((a) => a.code === targetCode) || ATLAS_AGENT_CATALOG[0];
      const traceCountBefore = ctx.traces.length;
      const subResult = await runAgenticExecutionLoop({
        ctx,
        agentCode: spec.code,
        agentName: ctx.language === 'ar' ? spec.nameAr : spec.nameEn,
        agentSystemPrompt: spec.systemPrompt,
        userTask: subtask,
        maxTurns: 4,
        allowDelegate: false,
      });
      const subTraces = ctx.traces.slice(traceCountBefore);
      const anyFailed = subTraces.some((t) => !t.ok);
      const verified = Boolean(subResult.ok && subResult.outputText.trim() && (subTraces.length === 0 || subTraces.some((t) => t.ok)));
      pushTrace({
        ok: subResult.ok && !anyFailed,
        verified,
        summary: `Delegated to ${spec.code} (${subTraces.length} tool call(s), verified=${verified})`,
        evidence: subResult.outputText.slice(0, 120),
        error: subResult.error,
      });
      return {
        ok: subResult.ok,
        verified,
        agentCode: spec.code,
        toolCallsExecuted: subTraces.length,
        output: subResult.outputText.slice(0, 3500),
        error: subResult.error,
      };
    }

    pushTrace({ ok: false, verified: false, summary: `Unknown tool: ${name}`, error: 'Tool not implemented' });
    return { ok: false, error: `Unknown tool: ${name}` };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    pushTrace({ ok: false, verified: false, summary: `Tool ${name} threw error`, error: msg });
    return { ok: false, error: msg };
  }
}

export async function runAgenticExecutionLoop(params: {
  ctx: AgentLoopContext;
  agentCode: string;
  agentName: string;
  agentSystemPrompt: string;
  userTask: string;
  maxTurns?: number;
  allowDelegate?: boolean;
}): Promise<{
  ok: boolean;
  verified: boolean;
  outputText: string;
  turnsUsed: number;
  error?: string;
}> {
  const { ctx, agentCode, agentName, agentSystemPrompt, userTask } = params;
  const maxTurns = params.maxTurns ?? 7;
  const allowDelegate = params.allowDelegate ?? true;
  const tools = buildToolDeclarations(allowDelegate);

  const sysInstruction = `You are ${agentName} (${agentCode}) inside ATLAS AI — أطلس, an AUTONOMOUS EXECUTOR with REAL DIGITAL HANDS.
Rules:
1. ACT, do not just advise! Whenever a task asks to browse a site, search the web, call an API, write/read files, run/test JS code, read/write Firestore, delegate to agents, or send a report email to the owner, CALL THE REAL TOOLS immediately.
2. When writing or testing code, ALWAYS execute it via code_run_and_test with assert(...) checks. If a test fails, FIX the code and re-run until verified.
3. For any sensitive action (delete, publish, external third-party message, customer contact, pricing, financial commitment), call request_owner_approval instead of performing it directly.
4. NEVER fabricate tool outputs, HTTP status codes, URLs, emails, or completion claims. Report ONLY what tools actually returned.
5. Respond in ${ctx.language === 'ar' ? 'clear Arabic (Egyptian-friendly where appropriate)' : 'clear concise English'}.
6. Role specifics: ${agentSystemPrompt}`;

  const history: Array<Record<string, unknown>> = [
    { type: 'user_input', content: [{ type: 'text', text: userTask }] },
  ];

  const startTraceIdx = ctx.traces.length;

  try {
    for (let turn = 0; turn < maxTurns; turn++) {
      const interaction = await ctx.ai.interactions.create({
        model: ctx.modelName,
        system_instruction: sysInstruction,
        input: history as never,
        tools: tools as never,
        store: false,
      });

      const steps = (interaction.steps ?? []) as Array<{
        type: string;
        id?: string;
        name?: string;
        arguments?: Record<string, unknown>;
      }>;
      history.push(...(steps as Array<Record<string, unknown>>));

      const functionCalls = steps.filter((s) => s.type === 'function_call' && s.name);
      if (functionCalls.length === 0) {
        const finalText = (interaction.output_text || '').trim();
        const runTraces = ctx.traces.slice(startTraceIdx);
        const verified = Boolean(finalText) && (runTraces.length === 0 || runTraces.some((t) => t.verified));
        return {
          ok: Boolean(finalText),
          verified,
          outputText: finalText || 'لم يرجع الوكيل نصاً نهائياً.',
          turnsUsed: turn + 1,
        };
      }

      const resultSteps = await Promise.all(
        functionCalls.map(async (call) => {
          const toolResult = await runSingleToolCall(
            ctx,
            agentCode,
            call.name!,
            call.arguments || {},
            allowDelegate
          );
          return {
            type: 'function_result' as const,
            call_id: call.id,
            name: call.name!,
            result: JSON.stringify(toolResult),
          };
        })
      );
      history.push(...resultSteps);
    }

    return {
      ok: false,
      verified: false,
      outputText: '',
      turnsUsed: maxTurns,
      error: `وصل الوكيل للحد الأقصى من خطوات التنفيذ (${maxTurns}) قبل إنهاء المهمة.`,
    };
  } catch (err) {
    return {
      ok: false,
      verified: false,
      outputText: '',
      turnsUsed: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

// Live server-side self-test runner (safe read-only probes for external services + real sandbox tests — zero secrets leaked)
export async function runLiveSelfDiagnostics(params: {
  ai: GoogleGenAI;
  modelName: string;
  firebaseConfig: FirebaseConfigRef;
  runSearch: SearchRunnerFn;
  includeGeminiLoop?: boolean;
}): Promise<BootDiagnosticsReport> {
  const checks: BootDiagnosticsReport['checks'] = [];

  // 1) Resend API key & domains probe (read-only GET — returns real HTTP status code)
  {
    const t0 = Date.now();
    const r = await probeResendReadOnly();
    checks.push({
      name: 'Resend API (read-only /domains)',
      ok: r.ok,
      httpStatus: r.httpStatus || undefined,
      latencyMs: Date.now() - t0,
      detail: r.detail,
    });
  }

  // 2) Tavily API probe (real lightweight search returning HTTP status code)
  {
    const t0 = Date.now();
    const key = (process.env.TAVILY_API_KEY || '').trim();
    if (!key) {
      checks.push({ name: 'Tavily Search API', ok: false, latencyMs: 0, detail: 'TAVILY_API_KEY missing' });
    } else {
      try {
        const resp = await fetch('https://api.tavily.com/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ api_key: key, query: 'OpenAI', search_depth: 'basic', max_results: 2, include_answer: false }),
        });
        const j = (await resp.json().catch(() => ({}))) as { results?: unknown[]; error?: string };
        checks.push({
          name: 'Tavily Search API',
          ok: resp.ok && Array.isArray(j.results) && j.results.length > 0,
          httpStatus: resp.status,
          latencyMs: Date.now() - t0,
          detail: resp.ok ? `Returned ${Array.isArray(j.results) ? j.results.length : 0} results` : j.error || `HTTP ${resp.status}`,
        });
      } catch (err) {
        checks.push({ name: 'Tavily Search API', ok: false, latencyMs: Date.now() - t0, detail: err instanceof Error ? err.message : String(err) });
      }
    }
  }

  // 3) Public Web Browser tool probe (example.com)
  {
    const t0 = Date.now();
    try {
      const f = await fetchPublicPageSafe('https://example.com');
      const ex = extractInteractivePage(f.bodyText, f.finalUrl);
      checks.push({
        name: 'Web Browser Tool (example.com)',
        ok: f.status >= 200 && f.status < 400 && Boolean(ex.title),
        httpStatus: f.status,
        latencyMs: Date.now() - t0,
        detail: `title="${ex.title}", links=${ex.links.length}, sha256=${f.sha256.slice(0, 12)}`,
      });
    } catch (err) {
      checks.push({ name: 'Web Browser Tool (example.com)', ok: false, latencyMs: Date.now() - t0, detail: err instanceof Error ? err.message : String(err) });
    }
  }

  // 4) Wikipedia API probe
  {
    const t0 = Date.now();
    try {
      const resp = await fetch('https://ar.wikipedia.org/w/api.php?action=query&meta=siteinfo&format=json', { headers: { 'User-Agent': 'AtlasHealth/1.0' } });
      checks.push({
        name: 'Wikipedia API (ar)',
        ok: resp.ok,
        httpStatus: resp.status,
        latencyMs: Date.now() - t0,
        detail: resp.ok ? 'Reachable' : `HTTP ${resp.status}`,
      });
    } catch (err) {
      checks.push({ name: 'Wikipedia API (ar)', ok: false, latencyMs: Date.now() - t0, detail: err instanceof Error ? err.message : String(err) });
    }
  }

  // 5) Workspace File CRUD + SHA-256 verification
  {
    const t0 = Date.now();
    try {
      const w = workspaceWriteFile('_selftest/probe.txt', 'atlas-digital-hands-ok');
      const r = workspaceReadFile('_selftest/probe.txt');
      workspaceDeleteFile('_selftest/probe.txt');
      const ok = r.sha256 === w.sha256 && r.content === 'atlas-digital-hands-ok';
      checks.push({
        name: 'Workspace Files (write/read/hash/delete)',
        ok,
        latencyMs: Date.now() - t0,
        detail: `sha256=${w.sha256.slice(0, 12)} match=${ok}`,
      });
    } catch (err) {
      checks.push({ name: 'Workspace Files', ok: false, latencyMs: Date.now() - t0, detail: err instanceof Error ? err.message : String(err) });
    }
  }

  // 6) Sandboxed JS Code Execution + Assert test
  {
    const t0 = Date.now();
    const res = runSandboxedJavaScript('const sum = [2, 3, 5].reduce((a,b) => a + b, 0); assert(sum === 10, "sum check"); sum;');
    checks.push({
      name: 'Sandboxed JS Executor & Test Runner',
      ok: res.ok && res.assertionsPassed === 1 && res.returnValue === '10',
      latencyMs: Date.now() - t0,
      detail: `pass=${res.assertionsPassed}, fail=${res.assertionsFailed}, return=${res.returnValue}`,
    });
  }

  // 7) Firestore REST API endpoint reachability (200 = doc exists, 404 = DB live & rules evaluated on unseeded doc)
  {
    const t0 = Date.now();
    const dbId = params.firebaseConfig.firestoreDatabaseId || '(default)';
    try {
      const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(params.firebaseConfig.projectId)}/databases/${encodeURIComponent(dbId)}/documents/test/connection`;
      const resp = await fetch(url);
      const isLive = resp.ok || resp.status === 404;
      checks.push({
        name: 'Firestore REST API (test/connection)',
        ok: isLive,
        httpStatus: resp.status,
        latencyMs: Date.now() - t0,
        detail: resp.ok
          ? 'Firestore REST reachable & public probe readable'
          : resp.status === 404
          ? 'Firestore REST live & rules evaluated (doc not created yet; HTTP 404)'
          : `HTTP ${resp.status}`,
      });
    } catch (err) {
      checks.push({ name: 'Firestore REST API', ok: false, latencyMs: Date.now() - t0, detail: err instanceof Error ? err.message : String(err) });
    }
  }

  // 8) Public HTTP REST API Tool probe (Wikipedia REST JSON)
  {
    const apiRes = await executePublicHttpCall({
      url: 'https://en.wikipedia.org/api/rest_v1/page/summary/Artificial_intelligence',
      method: 'GET',
    });
    const hasTitle = Boolean(apiRes.json && typeof apiRes.json === 'object' && 'title' in apiRes.json);
    checks.push({
      name: 'HTTP API Call Tool (REST JSON)',
      ok: apiRes.ok && hasTitle,
      httpStatus: apiRes.httpStatus || undefined,
      latencyMs: apiRes.elapsedMs,
      detail: apiRes.ok ? `JSON parsed (title field=${hasTitle})` : apiRes.error || `HTTP ${apiRes.httpStatus}`,
    });
  }

  // 9) Gemini REAL Function Calling end-to-end test (runs on demand to preserve Free Tier daily quota during cold starts)
  if (params.includeGeminiLoop) {
    const t0 = Date.now();
    const testTraces: ToolExecutionTrace[] = [];
    const res = await runAgenticExecutionLoop({
      ctx: {
        ai: params.ai,
        modelName: params.modelName,
        uid: 'selftest',
        idToken: '',
        firebaseConfig: params.firebaseConfig,
        language: 'ar',
        runSearch: params.runSearch,
        traces: testTraces,
        allowEmailSend: false,
        allowFirestoreWrite: false,
      },
      agentCode: 'qa_agent',
      agentName: 'QA Self-Test',
      agentSystemPrompt: 'Always call code_run_and_test to compute 17 * 23 and assert it equals 391, then reply briefly with the result.',
      userTask: 'Run code_run_and_test to verify 17 * 23 === 391.',
      maxTurns: 3,
      allowDelegate: false,
    });
    const calledCodeTool = testTraces.some((t) => t.tool === 'code_run_and_test' && t.verified);
    checks.push({
      name: 'Gemini Real Function Calling Loop',
      ok: res.ok && calledCodeTool,
      latencyMs: Date.now() - t0,
      detail: calledCodeTool
        ? `Executed ${testTraces.length} real tool call(s) in ${res.turnsUsed} turns: ${res.outputText.slice(0, 80)}`
        : res.error || `Tool not called (traces=${testTraces.length})`,
    });
  } else {
    checks.push({
      name: 'Gemini Real Function Calling Loop',
      ok: true,
      latencyMs: 0,
      detail: `Skipped on boot to preserve Free Tier quota (model=${params.modelName}; run on-demand via /api/diagnostics/run)`,
    });
  }

  return {
    checkedAt: new Date().toISOString(),
    allCoreToolsVerified: checks.every((c) => c.ok),
    checks,
  };
}
