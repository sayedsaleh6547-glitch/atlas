import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

export const CENTRAL_REPORT_EMAIL = 'novaai.digital123s@gmail.com';
const DEFAULT_WORKSPACE = path.resolve(process.cwd(), '.atlas_workspace');

function initWorkspaceRoot(): string {
  try {
    if (!fs.existsSync(DEFAULT_WORKSPACE)) {
      fs.mkdirSync(DEFAULT_WORKSPACE, { recursive: true });
    }
    fs.accessSync(DEFAULT_WORKSPACE, fs.constants.W_OK);
    return DEFAULT_WORKSPACE;
  } catch {
    const tmpRoot = path.join(os.tmpdir(), 'atlas_workspace');
    if (!fs.existsSync(tmpRoot)) {
      fs.mkdirSync(tmpRoot, { recursive: true });
    }
    return tmpRoot;
  }
}

export const WORKSPACE_ROOT = initWorkspaceRoot();

export interface ToolExecutionTrace {
  id: string;
  tool: string;
  agentCode: string;
  ok: boolean;
  verified: boolean;
  httpStatus?: number;
  durationMs: number;
  summary: string;
  evidence?: string;
  error?: string;
  timestamp: string;
}

export interface FirebaseConfigRef {
  projectId: string;
  firestoreDatabaseId: string;
}

export function isPrivateIp(ip: string): boolean {
  const clean = ip.toLowerCase().replace(/^::ffff:/, '');
  if (net.isIPv4(clean)) {
    const parts = clean.split('.').map(Number);
    if (parts[0] === 0 || parts[0] === 10 || parts[0] === 127) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] >= 224) return true;
    return false;
  }
  if (net.isIPv6(clean)) {
    if (
      clean === '::1' ||
      clean === '::' ||
      clean.startsWith('fc') ||
      clean.startsWith('fd') ||
      clean.startsWith('fe80')
    ) {
      return true;
    }
  }
  return false;
}

export async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('رابط غير صالح.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('يُسمح فقط بروابط http:// أو https:// العامة.');
  }
  const host = parsed.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('الوصول إلى العناوين المحلية أو الداخلية محظور أمنياً.');
  }
  if (net.isIP(host) && isPrivateIp(host)) {
    throw new Error('الوصول إلى عناوين IP الخاصة أو المحلية محظور أمنياً.');
  }
  const lookups = await dns.lookup(host, { all: true });
  if (!lookups.length) {
    throw new Error('تعذر حل اسم النطاق.');
  }
  for (const record of lookups) {
    if (isPrivateIp(record.address)) {
      throw new Error('تم حظر الطلب لأن النطاق يشير إلى شبكة خاصة أو محلية.');
    }
  }
  return parsed;
}

export function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

export async function fetchPublicPageSafe(rawUrl: string): Promise<{
  finalUrl: string;
  status: number;
  contentType: string;
  byteLength: number;
  sha256: string;
  elapsedMs: number;
  bodyText: string;
}> {
  const started = Date.now();
  let currentUrl = await assertSafePublicUrl(rawUrl);
  let resp: globalThis.Response | null = null;

  for (let hop = 0; hop <= 3; hop++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    resp = await fetch(currentUrl.toString(), {
      method: 'GET',
      redirect: 'manual',
      signal: controller.signal,
      headers: {
        'User-Agent': 'AtlasBrowserAgent/1.0 (+public-read-only)',
        Accept: 'text/html,text/plain,application/json;q=0.9,*/*;q=0.1',
      },
    });
    clearTimeout(timer);

    if (resp.status >= 300 && resp.status < 400) {
      const location = resp.headers.get('location');
      if (!location) break;
      currentUrl = await assertSafePublicUrl(new URL(location, currentUrl).toString());
      continue;
    }
    break;
  }

  if (!resp) {
    throw new Error('لم يصل أي رد من الموقع.');
  }

  const contentType = resp.headers.get('content-type') || 'application/octet-stream';
  if (
    !contentType.includes('text/') &&
    !contentType.includes('application/json') &&
    !contentType.includes('application/xml') &&
    !contentType.includes('+xml')
  ) {
    throw new Error(`نوع المحتوى غير نصي (${contentType}).`);
  }

  const maxBytes = 350_000;
  const arrayBuf = await resp.arrayBuffer();
  const sliced = Buffer.from(arrayBuf.slice(0, maxBytes));
  const sha256 = crypto.createHash('sha256').update(sliced).digest('hex');

  return {
    finalUrl: currentUrl.toString(),
    status: resp.status,
    contentType,
    byteLength: sliced.byteLength,
    sha256,
    elapsedMs: Date.now() - started,
    bodyText: sliced.toString('utf8'),
  };
}

export function extractInteractivePage(html: string, baseUrl: string) {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch
    ? decodeHtmlEntities(titleMatch[1].replace(/\s+/g, ' ').trim()).slice(0, 200)
    : '';

  const headings: string[] = [];
  const headingRegex = /<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi;
  let hMatch: RegExpExecArray | null;
  while ((hMatch = headingRegex.exec(html)) !== null && headings.length < 15) {
    const clean = decodeHtmlEntities(hMatch[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
    if (clean) headings.push(clean.slice(0, 140));
  }

  const links: Array<{ text: string; url: string }> = [];
  const seenLinks = new Set<string>();
  const linkRegex = /<a\s+[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let lMatch: RegExpExecArray | null;
  while ((lMatch = linkRegex.exec(html)) !== null && links.length < 15) {
    try {
      const abs = new URL(lMatch[1], baseUrl).toString();
      if (!/^https?:\/\//i.test(abs) || seenLinks.has(abs)) continue;
      seenLinks.add(abs);
      const label = decodeHtmlEntities(lMatch[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, 90);
      links.push({ text: label || abs, url: abs });
    } catch {
      // skip invalid URL
    }
  }

  // Discover interactive forms & input fields (action URLs resolved safely)
  const forms: Array<{ method: string; action: string; fields: string[] }> = [];
  const formRegex = /<form([^>]*)>([\s\S]*?)<\/form>/gi;
  let fMatch: RegExpExecArray | null;
  while ((fMatch = formRegex.exec(html)) !== null && forms.length < 5) {
    const attrs = fMatch[1] || '';
    const inner = fMatch[2] || '';
    const methodMatch = attrs.match(/method=["']?([a-z]+)/i);
    const actionMatch = attrs.match(/action=["']([^"']+)["']/i);
    const fields: string[] = [];
    const inputRegex = /<(?:input|textarea|select)[^>]*name=["']([^"']+)["']/gi;
    let iMatch: RegExpExecArray | null;
    while ((iMatch = inputRegex.exec(inner)) !== null && fields.length < 12) {
      if (!fields.includes(iMatch[1])) fields.push(iMatch[1]);
    }
    let resolvedAction = baseUrl;
    if (actionMatch?.[1]) {
      try {
        resolvedAction = new URL(actionMatch[1], baseUrl).toString();
      } catch {
        resolvedAction = baseUrl;
      }
    }
    forms.push({
      method: (methodMatch?.[1] || 'GET').toUpperCase(),
      action: resolvedAction,
      fields,
    });
  }

  const cleanText = decodeHtmlEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  ).slice(0, 9000);

  return { title, headings, links, forms, cleanText };
}

// Safe public HTTP API caller (SSRF protected, headers allowlisted)
export async function executePublicHttpCall(params: {
  url: string;
  method?: string;
  jsonBody?: unknown;
  headers?: Record<string, string>;
}): Promise<{
  ok: boolean;
  httpStatus: number;
  finalUrl: string;
  contentType: string;
  elapsedMs: number;
  bodyText: string;
  json?: unknown;
  error?: string;
}> {
  const started = Date.now();
  const method = (params.method || 'GET').toUpperCase();
  if (!['GET', 'POST', 'PUT', 'HEAD'].includes(method)) {
    return {
      ok: false,
      httpStatus: 0,
      finalUrl: params.url,
      contentType: '',
      elapsedMs: Date.now() - started,
      bodyText: '',
      error: `Method ${method} غير مسموح به عبر الأداة العامة. الحذف يتطلب موافقة المالك.`,
    };
  }

  try {
    const safeUrl = await assertSafePublicUrl(params.url);
    const blockedHeaderNames = new Set([
      'authorization',
      'cookie',
      'host',
      'x-api-key',
      'proxy-authorization',
      'content-length',
    ]);
    const cleanHeaders: Record<string, string> = {
      'User-Agent': 'AtlasApiTool/1.0',
      Accept: 'application/json,text/plain,text/html;q=0.8',
    };
    if (params.headers && typeof params.headers === 'object') {
      for (const [k, v] of Object.entries(params.headers)) {
        if (!blockedHeaderNames.has(k.toLowerCase()) && typeof v === 'string' && v.length < 300) {
          cleanHeaders[k] = v;
        }
      }
    }

    let body: string | undefined;
    if ((method === 'POST' || method === 'PUT') && params.jsonBody !== undefined) {
      cleanHeaders['Content-Type'] = 'application/json';
      body = typeof params.jsonBody === 'string' ? params.jsonBody : JSON.stringify(params.jsonBody);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    const resp = await fetch(safeUrl.toString(), {
      method,
      redirect: 'manual',
      headers: cleanHeaders,
      body,
      signal: controller.signal,
    });
    clearTimeout(timer);

    const contentType = resp.headers.get('content-type') || '';
    const buf = Buffer.from((await resp.arrayBuffer()).slice(0, 120_000));
    const bodyText = buf.toString('utf8');
    let parsedJson: unknown;
    if (contentType.includes('application/json') && bodyText.trim()) {
      try {
        parsedJson = JSON.parse(bodyText);
      } catch {
        // leave raw bodyText
      }
    }

    return {
      ok: resp.ok,
      httpStatus: resp.status,
      finalUrl: safeUrl.toString(),
      contentType,
      elapsedMs: Date.now() - started,
      bodyText: bodyText.slice(0, 5000),
      json: parsedJson,
    };
  } catch (err) {
    return {
      ok: false,
      httpStatus: 0,
      finalUrl: params.url,
      contentType: '',
      elapsedMs: Date.now() - started,
      bodyText: '',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

// Sandboxed workspace file operations (strictly confined inside .atlas_workspace)
function resolveSafeWorkspacePath(relPath: string): string {
  const cleaned = String(relPath || '').replace(/^\/+/, '').trim();
  if (!cleaned || cleaned.includes('\0')) {
    throw new Error('مسار ملف غير صالح داخل مساحة عمل أطلس.');
  }
  const resolved = path.resolve(WORKSPACE_ROOT, cleaned);
  if (resolved !== WORKSPACE_ROOT && !resolved.startsWith(WORKSPACE_ROOT + path.sep)) {
    throw new Error('تم حظر الوصول خارج مساحة عمل أطلس المعزولة.');
  }
  return resolved;
}

export function workspaceListFiles(subDir = ''): Array<{ path: string; sizeBytes: number; updatedAt: string }> {
  const base = subDir ? resolveSafeWorkspacePath(subDir) : WORKSPACE_ROOT;
  if (!fs.existsSync(base)) return [];
  const results: Array<{ path: string; sizeBytes: number; updatedAt: string }> = [];

  const walk = (dir: string, depth: number) => {
    if (depth > 3 || results.length >= 100) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, depth + 1);
      } else if (entry.isFile()) {
        const st = fs.statSync(full);
        results.push({
          path: path.relative(WORKSPACE_ROOT, full).replace(/\\/g, '/'),
          sizeBytes: st.size,
          updatedAt: st.mtime.toISOString(),
        });
      }
    }
  };
  walk(base, 0);
  return results;
}

export function workspaceWriteFile(relPath: string, content: string): {
  path: string;
  byteLength: number;
  sha256: string;
} {
  const target = resolveSafeWorkspacePath(relPath);
  if (target === WORKSPACE_ROOT) throw new Error('يجب تحديد اسم ملف صالح.');
  const buf = Buffer.from(String(content ?? ''), 'utf8');
  if (buf.byteLength > 200_000) {
    throw new Error('الحد الأقصى لحجم الملف في مساحة العمل هو 200KB.');
  }
  const dir = path.dirname(target);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(target, buf);
  return {
    path: path.relative(WORKSPACE_ROOT, target).replace(/\\/g, '/'),
    byteLength: buf.byteLength,
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
  };
}

export function workspaceReadFile(relPath: string): {
  path: string;
  byteLength: number;
  sha256: string;
  content: string;
} {
  const target = resolveSafeWorkspacePath(relPath);
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
    throw new Error(`الملف غير موجود في مساحة العمل: ${relPath}`);
  }
  const realTarget = fs.realpathSync(target);
  const realRoot = fs.realpathSync(WORKSPACE_ROOT);
  if (!realTarget.startsWith(realRoot + path.sep)) {
    throw new Error('تم حظر قراءة رابط رمزي خارج مساحة العمل.');
  }
  const buf = fs.readFileSync(realTarget);
  return {
    path: path.relative(WORKSPACE_ROOT, realTarget).replace(/\\/g, '/'),
    byteLength: buf.byteLength,
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
    content: buf.toString('utf8').slice(0, 30_000),
  };
}

export function workspaceDeleteFile(relPath: string): { deleted: boolean; path: string } {
  const target = resolveSafeWorkspacePath(relPath);
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
    throw new Error(`الملف غير موجود: ${relPath}`);
  }
  fs.unlinkSync(target);
  return { deleted: true, path: path.relative(WORKSPACE_ROOT, target).replace(/\\/g, '/') };
}

// Safe sandboxed JavaScript execution + assertion testing (NO process, fs, require, fetch)
export function runSandboxedJavaScript(code: string, timeoutMs = 2500): {
  ok: boolean;
  verified: boolean;
  stdout: string[];
  stderr: string[];
  returnValue: string;
  assertionsPassed: number;
  assertionsFailed: number;
  elapsedMs: number;
  error?: string;
} {
  const started = Date.now();
  const stdout: string[] = [];
  const stderr: string[] = [];
  let assertionsPassed = 0;
  let assertionsFailed = 0;

  const formatVal = (v: unknown): string => {
    if (typeof v === 'string') return v;
    try {
      return JSON.stringify(v);
    } catch {
      return String(v);
    }
  };

  const sandboxObj = Object.create(null);
  sandboxObj.console = Object.freeze({
    log: (...args: unknown[]) => {
      if (stdout.length < 50) stdout.push(args.map(formatVal).join(' ').slice(0, 400));
    },
    warn: (...args: unknown[]) => {
      if (stderr.length < 30) stderr.push(args.map(formatVal).join(' ').slice(0, 400));
    },
    error: (...args: unknown[]) => {
      if (stderr.length < 30) stderr.push(args.map(formatVal).join(' ').slice(0, 400));
    },
  });
  sandboxObj.assert = (cond: unknown, msg = 'Assertion failed') => {
    if (cond) {
      assertionsPassed += 1;
    } else {
      assertionsFailed += 1;
      stderr.push(`ASSERT FAIL: ${String(msg)}`);
    }
  };
  sandboxObj.Math = Math;
  sandboxObj.Date = Date;
  sandboxObj.JSON = JSON;
  sandboxObj.Array = Array;
  sandboxObj.Object = Object;
  sandboxObj.String = String;
  sandboxObj.Number = Number;
  sandboxObj.Boolean = Boolean;
  sandboxObj.RegExp = RegExp;
  sandboxObj.Map = Map;
  sandboxObj.Set = Set;
  sandboxObj.parseInt = parseInt;
  sandboxObj.parseFloat = parseFloat;
  sandboxObj.isNaN = isNaN;
  sandboxObj.isFinite = isFinite;

  try {
    const context = vm.createContext(sandboxObj, {
      codeGeneration: { strings: false, wasm: false },
    });
    const script = new vm.Script(code, { filename: 'atlas_sandbox.js' });
    const result = script.runInContext(context, { timeout: Math.min(3000, Math.max(200, timeoutMs)) });
    const ok = assertionsFailed === 0;
    return {
      ok,
      verified: ok,
      stdout,
      stderr,
      returnValue: result === undefined ? 'undefined' : formatVal(result).slice(0, 1500),
      assertionsPassed,
      assertionsFailed,
      elapsedMs: Date.now() - started,
    };
  } catch (err) {
    return {
      ok: false,
      verified: false,
      stdout,
      stderr,
      returnValue: '',
      assertionsPassed,
      assertionsFailed,
      elapsedMs: Date.now() - started,
      error: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
    };
  }
}

// Firestore REST API encoding/decoding (passes caller's verified Firebase ID token — zero IAM needed)
const ALLOWED_FIRESTORE_COLLECTIONS = new Set([
  'tasks',
  'agents',
  'approvals',
  'leads',
  'customers',
  'invoices',
  'knowledge',
  'files',
  'schedules',
  'auditLogs',
  'serviceOutputs',
]);

function toFirestoreValue(val: unknown): Record<string, unknown> {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => toFirestoreValue(item)) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      fields[k] = toFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function fromFirestoreValue(v: Record<string, unknown> | undefined): unknown {
  if (!v) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) {
    const arr = (v.arrayValue as { values?: Array<Record<string, unknown>> })?.values || [];
    return arr.map((item) => fromFirestoreValue(item));
  }
  if ('mapValue' in v) {
    const fields = (v.mapValue as { fields?: Record<string, Record<string, unknown>> })?.fields || {};
    const out: Record<string, unknown> = {};
    for (const [k, inner] of Object.entries(fields)) {
      out[k] = fromFirestoreValue(inner);
    }
    return out;
  }
  return v;
}

function firestoreBaseUrl(cfg: FirebaseConfigRef): string {
  const dbId = cfg.firestoreDatabaseId || '(default)';
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/${encodeURIComponent(dbId)}/documents`;
}

export async function firestoreRestList(
  cfg: FirebaseConfigRef,
  idToken: string,
  uid: string,
  collectionName: string,
  maxLimit = 20
): Promise<{ ok: boolean; httpStatus: number; docs: Array<Record<string, unknown>>; error?: string }> {
  if (!ALLOWED_FIRESTORE_COLLECTIONS.has(collectionName)) {
    return { ok: false, httpStatus: 400, docs: [], error: `Collection غير مسموح: ${collectionName}` };
  }
  const url = `${firestoreBaseUrl(cfg)}:runQuery`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: collectionName }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'ownerId' },
            op: 'EQUAL',
            value: { stringValue: uid },
          },
        },
        limit: Math.min(50, Math.max(1, maxLimit)),
      },
    }),
  });
  const data = (await resp.json().catch(() => [])) as Array<{
    document?: { name: string; fields?: Record<string, Record<string, unknown>> };
    error?: { message?: string };
  }>;
  if (!resp.ok) {
    const errMsg = Array.isArray(data) ? data[0]?.error?.message : (data as { error?: { message?: string } })?.error?.message;
    return { ok: false, httpStatus: resp.status, docs: [], error: errMsg || `HTTP ${resp.status}` };
  }
  const docs: Array<Record<string, unknown>> = [];
  if (Array.isArray(data)) {
    for (const row of data) {
      if (!row.document) continue;
      const id = row.document.name.split('/').pop() || '';
      const fieldsObj: Record<string, unknown> = { id };
      for (const [k, v] of Object.entries(row.document.fields || {})) {
        fieldsObj[k] = fromFirestoreValue(v);
      }
      docs.push(fieldsObj);
    }
  }
  return { ok: true, httpStatus: resp.status, docs };
}

export async function firestoreRestCreate(
  cfg: FirebaseConfigRef,
  idToken: string,
  uid: string,
  collectionName: string,
  rawFields: Record<string, unknown>,
  docPrefix = 'ag'
): Promise<{ ok: boolean; httpStatus: number; docId?: string; error?: string }> {
  if (!ALLOWED_FIRESTORE_COLLECTIONS.has(collectionName)) {
    return { ok: false, httpStatus: 400, error: `Collection غير مسموح: ${collectionName}` };
  }
  const safeId = `${docPrefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`.replace(/[^a-zA-Z0-9_-]/g, '');
  const dbId = cfg.firestoreDatabaseId || '(default)';
  const docName = `projects/${cfg.projectId}/databases/${dbId}/documents/${collectionName}/${safeId}`;
  const commitUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/${encodeURIComponent(dbId)}/documents:commit`;

  const fields: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rawFields)) {
    if (k === 'createdAt' || k === 'updatedAt' || k === 'ownerId') continue;
    fields[k] = toFirestoreValue(v);
  }
  fields.ownerId = { stringValue: uid };

  const fieldTransforms: Array<{ fieldPath: string; setToServerValue: string }> = [
    { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
  ];
  if (collectionName !== 'auditLogs') {
    fieldTransforms.push({ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' });
  }

  const resp = await fetch(commitUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      writes: [
        {
          update: {
            name: docName,
            fields,
          },
          updateTransforms: fieldTransforms,
          currentDocument: { exists: false },
        },
      ],
    }),
  });
  const json = (await resp.json().catch(() => ({}))) as { error?: { message?: string } };
  if (!resp.ok) {
    return { ok: false, httpStatus: resp.status, error: json.error?.message || `HTTP ${resp.status}` };
  }
  return { ok: true, httpStatus: resp.status, docId: safeId };
}

export async function firestoreRestUpdate(
  cfg: FirebaseConfigRef,
  idToken: string,
  collectionName: string,
  docId: string,
  rawFields: Record<string, unknown>
): Promise<{ ok: boolean; httpStatus: number; error?: string }> {
  if (!ALLOWED_FIRESTORE_COLLECTIONS.has(collectionName)) {
    return { ok: false, httpStatus: 400, error: `Collection غير مسموح: ${collectionName}` };
  }
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(docId)) {
    return { ok: false, httpStatus: 400, error: 'docId غير صالح.' };
  }
  const dbId = cfg.firestoreDatabaseId || '(default)';
  const docName = `projects/${cfg.projectId}/databases/${dbId}/documents/${collectionName}/${docId}`;
  const commitUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/${encodeURIComponent(dbId)}/documents:commit`;

  const fields: Record<string, unknown> = {};
  const fieldPaths: string[] = [];
  for (const [k, v] of Object.entries(rawFields)) {
    if (k === 'createdAt' || k === 'updatedAt' || k === 'ownerId') continue;
    fields[k] = toFirestoreValue(v);
    fieldPaths.push(k);
  }

  const resp = await fetch(commitUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      writes: [
        {
          update: { name: docName, fields },
          updateMask: { fieldPaths },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
          currentDocument: { exists: true },
        },
      ],
    }),
  });
  const json = (await resp.json().catch(() => ({}))) as { error?: { message?: string } };
  if (!resp.ok) {
    return { ok: false, httpStatus: resp.status, error: json.error?.message || `HTTP ${resp.status}` };
  }
  return { ok: true, httpStatus: resp.status };
}

// Resend email sender (official email channel ONLY)
export async function sendResendEmail(params: {
  actionName: string;
  subject?: string;
  doingNow: string;
  completed: string;
  remaining: string;
  details?: string;
  errorReason?: string;
}): Promise<{
  sent: boolean;
  httpStatus: number;
  to: string;
  subject: string;
  provider: 'resend' | 'none';
  messageId?: string;
  error?: string;
  timestamp: string;
}> {
  const timestamp = new Date().toISOString();
  const subject = (params.subject || `أطلس — تقرير إجراء: ${params.actionName}`).slice(0, 180);
  const textBody = [
    `المشروع: ATLAS AI — أطلس`,
    `الإجراء: ${params.actionName}`,
    `الوقت (UTC): ${timestamp}`,
    ``,
    `1) ما يتم تنفيذه الآن:`,
    params.doingNow || '—',
    ``,
    `2) ما تم إنجازه:`,
    params.completed || '—',
    ``,
    `3) ما المتبقي:`,
    params.remaining || '—',
    params.details ? `\n4) تفاصيل إضافية:\n${params.details}` : '',
    params.errorReason ? `\n5) سبب الخطأ الحقيقي:\n${params.errorReason}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const apiKey = (process.env.RESEND_API_KEY || '').trim();
  if (!apiKey) {
    return {
      sent: false,
      httpStatus: 0,
      to: CENTRAL_REPORT_EMAIL,
      subject,
      provider: 'none',
      error: 'مفتاح RESEND_API_KEY غير متوفر في أسرار بيئة التشغيل على الخادم.',
      timestamp,
    };
  }

  const fromAddr = (process.env.RESEND_FROM || 'onboarding@resend.dev').trim();
  try {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromAddr,
        to: [CENTRAL_REPORT_EMAIL],
        subject,
        text: textBody,
      }),
    });
    const json = (await resp.json().catch(() => ({}))) as {
      id?: string;
      message?: string;
      name?: string;
    };
    if (!resp.ok) {
      return {
        sent: false,
        httpStatus: resp.status,
        to: CENTRAL_REPORT_EMAIL,
        subject,
        provider: 'resend',
        error: json.message || json.name || `Resend HTTP ${resp.status}`,
        timestamp,
      };
    }
    return {
      sent: true,
      httpStatus: resp.status,
      to: CENTRAL_REPORT_EMAIL,
      subject,
      provider: 'resend',
      messageId: json.id,
      timestamp,
    };
  } catch (err) {
    return {
      sent: false,
      httpStatus: 0,
      to: CENTRAL_REPORT_EMAIL,
      subject,
      provider: 'resend',
      error: err instanceof Error ? err.message : String(err),
      timestamp,
    };
  }
}

export async function probeResendReadOnly(): Promise<{
  configured: boolean;
  ok: boolean;
  httpStatus: number;
  senderMode: 'custom_domain' | 'resend_sandbox' | 'none';
  detail: string;
}> {
  const apiKey = (process.env.RESEND_API_KEY || '').trim();
  const fromAddr = (process.env.RESEND_FROM || 'onboarding@resend.dev').trim();
  if (!apiKey) {
    return { configured: false, ok: false, httpStatus: 0, senderMode: 'none', detail: 'RESEND_API_KEY missing' };
  }
  const senderMode = fromAddr.toLowerCase().includes('onboarding@resend.dev') ? 'resend_sandbox' : 'custom_domain';
  try {
    const resp = await fetch('https://api.resend.com/domains', {
      method: 'GET',
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    const json = (await resp.json().catch(() => ({}))) as { data?: Array<{ status?: string }>; message?: string; name?: string };
    const msg = json.message || json.name || '';
    const isSendOnlyKey =
      resp.status === 401 && /restricted to only send emails/i.test(msg);
    return {
      configured: true,
      ok: resp.ok || isSendOnlyKey,
      httpStatus: resp.status,
      senderMode,
      detail: resp.ok
        ? `Domains reachable (${Array.isArray(json.data) ? json.data.length : 0} domain(s), senderMode=${senderMode})`
        : isSendOnlyKey
        ? `Valid send-only API key (GET /domains restricted by scope; POST /emails enabled; senderMode=${senderMode})`
        : msg || `HTTP ${resp.status}`,
    };
  } catch (err) {
    return {
      configured: true,
      ok: false,
      httpStatus: 0,
      senderMode,
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}
