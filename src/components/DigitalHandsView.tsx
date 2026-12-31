import { useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Code2,
  ExternalLink,
  FolderOpen,
  Globe,
  Hash,
  Loader2,
  Play,
  RefreshCw,
  Save,
  ShieldCheck,
  Wrench,
  XCircle,
} from 'lucide-react';
import { getAuthToken } from '../firebase';
import { createCloudFile, logAudit } from '../lib/dbService';
import type { BootDiagnosticsReport, CodeRunResult, Language, WorkspaceFileEntry } from '../types';

interface DigitalHandsViewProps {
  uid: string;
  language: Language;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'info' | 'success' | 'warning' | 'error', title: string, message: string) => void;
  onSendReport: (params: {
    actionName: string;
    doingNow: string;
    completed: string;
    remaining: string;
    details?: string;
    errorReason?: string;
  }) => Promise<unknown>;
}

type ToolTab = 'web' | 'workspace' | 'code' | 'checksum' | 'diagnostics';

interface WebReadResult {
  tool: string;
  verified: boolean;
  executedAt: string;
  finalUrl: string;
  httpStatus: number;
  contentType: string;
  byteLength: number;
  elapsedMs: number;
  sha256: string;
  title: string;
  headings: string[];
  links: Array<{ text: string; url: string }>;
  forms?: Array<{ method: string; action: string; fields: string[] }>;
  cleanText: string;
  analysis: string;
}

interface CodeInspectResult {
  tool: string;
  verified: boolean;
  executedAt: string;
  format: string;
  lines: number;
  chars: number;
  sha256: string;
  syntaxValid: boolean;
  syntaxError: string;
  issues: Array<{ severity: 'error' | 'warning'; message: string }>;
  aiSuggestion: string;
}

interface DeepDiagResult {
  checkedAt: string;
  resendConfigured: boolean;
  resendSender: string | null;
  tavilyConfigured: boolean;
  geminiConfigured: boolean;
  geminiPing: { ok: boolean; latencyMs: number; sample?: string; error?: string } | null;
  googleSearchCooldownSec: number;
  wikipedia: { ok: boolean; status: number; latencyMs: number; error?: string };
  duckduckgo: { ok: boolean; status: number; latencyMs: number; error?: string };
  firebaseProjectId: string | null;
  firestoreDatabaseId: string | null;
  memoryRssMb: number;
  uptimeSeconds: number;
}

export function DigitalHandsView({
  uid,
  language,
  onRefresh,
  onNotify,
  onSendReport,
}: DigitalHandsViewProps) {
  const isAr = language === 'ar';
  const [tab, setTab] = useState<ToolTab>('web');

  // Web Reader state
  const [webUrl, setWebUrl] = useState('');
  const [analyzeWithGemini, setAnalyzeWithGemini] = useState(true);
  const [analysisGoal, setAnalysisGoal] = useState('');
  const [webBusy, setWebBusy] = useState(false);
  const [webError, setWebError] = useState('');
  const [webResult, setWebResult] = useState<WebReadResult | null>(null);

  // Code Inspector state
  const [codeFormat, setCodeFormat] = useState<'javascript' | 'json' | 'html' | 'text'>('javascript');
  const [codeInput, setCodeInput] = useState('');
  const [fixWithGemini, setFixWithGemini] = useState(false);
  const [codeBusy, setCodeBusy] = useState(false);
  const [codeError, setCodeError] = useState('');
  const [codeResult, setCodeResult] = useState<CodeInspectResult | null>(null);

  // SHA-256 Checksum state
  const [hashInput, setHashInput] = useState('');
  const [hashBusy, setHashBusy] = useState(false);
  const [hashResult, setHashResult] = useState<{ sha256: string; byteLength: number; executedAt: string } | null>(null);

  // Deep Diagnostics & Boot Self-Test state
  const [pingGemini, setPingGemini] = useState(false);
  const [diagBusy, setDiagBusy] = useState(false);
  const [diagError, setDiagError] = useState('');
  const [diagResult, setDiagResult] = useState<DeepDiagResult | null>(null);
  const [bootDiag, setBootDiag] = useState<(BootDiagnosticsReport & { status?: string }) | null>(null);
  const [bootDiagBusy, setBootDiagBusy] = useState(false);

  // Workspace Files & Sandboxed JS Runner state
  const [wsFiles, setWsFiles] = useState<WorkspaceFileEntry[]>([]);
  const [wsPath, setWsPath] = useState('scripts/test.js');
  const [wsContent, setWsContent] = useState(
    'const total = [10, 20, 30].reduce((a, b) => a + b, 0);\nassert(total === 60, "sum must equal 60");\nconsole.log("Total:", total);\ntotal;'
  );
  const [wsBusy, setWsBusy] = useState(false);
  const [wsMsg, setWsMsg] = useState('');
  const [runResult, setRunResult] = useState<CodeRunResult | null>(null);

  const [savingCloud, setSavingCloud] = useState(false);

  const loadBootDiagnostics = async () => {
    try {
      const resp = await fetch('/api/diagnostics/summary');
      if (resp.ok) {
        const data = (await resp.json()) as BootDiagnosticsReport & { status?: string };
        setBootDiag(data);
      }
    } catch {
      // ignore transient network failure
    }
  };

  const handleRerunBootDiagnostics = async () => {
    setBootDiagBusy(true);
    setDiagError('');
    try {
      const token = await getAuthToken();
      const resp = await fetch('/api/diagnostics/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ sendTestEmail: false }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Diagnostics run failed');
      setBootDiag(data as BootDiagnosticsReport & { status?: string });
    } catch (err) {
      setDiagError(err instanceof Error ? err.message : String(err));
    } finally {
      setBootDiagBusy(false);
    }
  };

  const loadWorkspaceFiles = async () => {
    setWsBusy(true);
    setWsMsg('');
    try {
      const token = await getAuthToken();
      const resp = await fetch('/api/tools/workspace/files', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Failed to list files');
      setWsFiles(Array.isArray(data.files) ? data.files : []);
    } catch (err) {
      setWsMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setWsBusy(false);
    }
  };

  const handleWorkspaceWrite = async () => {
    if (!wsPath.trim()) return;
    setWsBusy(true);
    setWsMsg('');
    try {
      const token = await getAuthToken();
      const resp = await fetch('/api/tools/workspace/write', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ path: wsPath.trim(), content: wsContent }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Write failed');
      setWsMsg(`Saved ${data.path} (${data.byteLength}B) · sha256:${String(data.sha256).slice(0, 14)}`);
      await loadWorkspaceFiles();
    } catch (err) {
      setWsMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setWsBusy(false);
    }
  };

  const handleWorkspaceRead = async (targetPath: string) => {
    setWsBusy(true);
    setWsMsg('');
    try {
      const token = await getAuthToken();
      const resp = await fetch('/api/tools/workspace/read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ path: targetPath }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Read failed');
      setWsPath(data.path);
      setWsContent(data.content);
      setWsMsg(`Loaded ${data.path} (${data.byteLength}B) · sha256:${String(data.sha256).slice(0, 14)}`);
    } catch (err) {
      setWsMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setWsBusy(false);
    }
  };

  const handleCodeRun = async () => {
    if (!wsContent.trim()) return;
    setWsBusy(true);
    setRunResult(null);
    setWsMsg('');
    try {
      const token = await getAuthToken();
      const resp = await fetch('/api/tools/code-run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ code: wsContent, timeoutMs: 2500 }),
      });
      const data = await resp.json();
      if (!resp.ok && data.error && !('stdout' in data)) {
        throw new Error(data.error);
      }
      setRunResult(data as CodeRunResult);
    } catch (err) {
      setWsMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setWsBusy(false);
    }
  };

  useEffect(() => {
    if (tab === 'diagnostics') {
      void loadBootDiagnostics();
    } else if (tab === 'workspace') {
      void loadWorkspaceFiles();
    }
  }, [tab]);

  const handleWebRead = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!webUrl.trim()) return;
    setWebBusy(true);
    setWebError('');
    setWebResult(null);
    try {
      const token = await getAuthToken();
      const resp = await fetch('/api/tools/web-read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          url: webUrl.trim(),
          analyzeWithGemini,
          analysisGoal: analysisGoal.trim(),
          language,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Web read failed');
      }
      setWebResult(data as WebReadResult);
      await logAudit(
        uid,
        'agent',
        'web_reader_tool',
        'tool_web_read',
        'info',
        `Verified web read (${data.httpStatus}, ${data.byteLength}B) from ${data.finalUrl}`,
        data.finalUrl.slice(0, 190)
      );
      onNotify('success', isAr ? 'تمت قراءة الصفحة فعلياً' : 'Web page read verified', data.title || data.finalUrl);
      void onSendReport({
        actionName: `أداة قراءة الويب: ${data.title || data.finalUrl}`.slice(0, 120),
        doingNow: 'اكتمل جلب الصفحة العامة وتحليلها مع تسجيل بصمة SHA-256.',
        completed: `الحالة HTTP ${data.httpStatus} — ${data.byteLength} بايت — ${data.elapsedMs}ms`,
        remaining: 'حفظ التقرير في السحابة إن رغبت.',
        details: (data.analysis || data.cleanText || '').slice(0, 1500),
      });
      await onRefresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setWebError(msg);
      onNotify('error', isAr ? 'فشل قراءة الصفحة' : 'Web read failed', msg);
    } finally {
      setWebBusy(false);
    }
  };

  const handleSaveResultToCloud = async (fileName: string, contentText: string, checksum: string, category: 'report' | 'document') => {
    setSavingCloud(true);
    try {
      await createCloudFile(uid, {
        fileName,
        category,
        storageProvider: 'firestore_inline',
        mimeType: 'text/plain',
        sizeBytes: new Blob([contentText]).size,
        contentText: contentText.slice(0, 24000),
        externalUrl: '',
        version: '1.0',
        checksum: checksum.slice(0, 120),
      });
      onNotify('success', isAr ? 'تم الحفظ في ملفات السحابة' : 'Saved to cloud files', fileName);
      await onRefresh();
    } catch (err) {
      onNotify('error', isAr ? 'فشل الحفظ' : 'Save failed', err instanceof Error ? err.message : String(err));
    } finally {
      setSavingCloud(false);
    }
  };

  const handleCodeInspect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!codeInput.trim()) return;
    setCodeBusy(true);
    setCodeError('');
    setCodeResult(null);
    try {
      const token = await getAuthToken();
      const resp = await fetch('/api/tools/code-inspect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          code: codeInput,
          format: codeFormat,
          fixWithGemini,
          language,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Code inspection failed');
      setCodeResult(data as CodeInspectResult);
      await logAudit(
        uid,
        'agent',
        'qa_code_tool',
        'tool_code_inspect',
        data.verified ? 'info' : 'warning',
        `Inspected ${codeFormat} (${data.lines} lines, ${data.issues?.length || 0} findings, valid=${data.syntaxValid})`,
        `sha256:${String(data.sha256 || '').slice(0, 16)}`
      );
      onNotify(
        data.verified ? 'success' : 'warning',
        isAr ? 'اكتمل فحص الكود والأمان' : 'Code inspection complete',
        isAr ? `عدد الملاحظات: ${data.issues?.length || 0}` : `Findings: ${data.issues?.length || 0}`
      );
      await onRefresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setCodeError(msg);
      onNotify('error', isAr ? 'فشل فحص الكود' : 'Code inspection failed', msg);
    } finally {
      setCodeBusy(false);
    }
  };

  const handleChecksum = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hashInput) return;
    setHashBusy(true);
    try {
      const token = await getAuthToken();
      const resp = await fetch('/api/tools/checksum', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ content: hashInput }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Checksum failed');
      setHashResult(data);
      await logAudit(
        uid,
        'owner',
        'storage_manager',
        'tool_sha256',
        'info',
        `Generated SHA-256 checksum (${data.byteLength} bytes)`,
        String(data.sha256).slice(0, 24)
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', isAr ? 'خطأ' : 'Error', err instanceof Error ? err.message : String(err));
    } finally {
      setHashBusy(false);
    }
  };

  const handleDeepDiag = async () => {
    setDiagBusy(true);
    setDiagError('');
    setDiagResult(null);
    try {
      const token = await getAuthToken();
      const resp = await fetch('/api/tools/health-deep', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ pingGemini }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Diagnostics failed');
      setDiagResult(data as DeepDiagResult);
      await logAudit(
        uid,
        'system',
        'monitoring_agent',
        'tool_deep_health',
        'info',
        `Deep probe: wiki=${data.wikipedia?.ok}, ddg=${data.duckduckgo?.ok}, resend=${data.resendConfigured}, tavily=${data.tavilyConfigured}`,
        'api/tools/health-deep'
      );
      await onRefresh();
    } catch (err) {
      setDiagError(err instanceof Error ? err.message : String(err));
    } finally {
      setDiagBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="space-y-1 border-b border-slate-200 dark:border-slate-800 pb-5">
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Wrench className="w-6 h-6 text-amber-700 dark:text-amber-400" />
          {isAr ? 'الأدوات الرقمية والتنفيذ الحقيقي' : 'Real Digital Hands'}
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          {isAr
            ? 'أدوات تنفيذ فعلية متصلة بالخادم — ليست مجرد محادثة. كل عملية تُنفذ فعلياً وتُسجَّل بدليل تدقيق وبصمة تحقق SHA-256.'
            : 'Real server-side execution tools — not decorative buttons. Every action logs verifiable execution evidence and SHA-256 checksums.'}
        </p>
      </div>

      {/* Tool Selector */}
      <div className="flex flex-wrap gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg w-fit">
        {(
          [
            { id: 'web', icon: Globe, ar: 'قراءة وتحليل الويب', en: 'Web Reader' },
            { id: 'workspace', icon: FolderOpen, ar: 'الملفات وتشغيل الأكواد', en: 'Workspace & Run' },
            { id: 'code', icon: Code2, ar: 'فحص الكود والأمان', en: 'Code Inspector' },
            { id: 'checksum', icon: Hash, ar: 'بصمة تحقق الملفات', en: 'SHA-256 Hash' },
            { id: 'diagnostics', icon: Activity, ar: 'فحص الاتصال العميق', en: 'Deep Diagnostics' },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`min-h-[40px] px-3.5 inline-flex items-center gap-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                active
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {isAr ? item.ar : item.en}
            </button>
          );
        })}
      </div>

      {/* WEB READER */}
      {tab === 'web' && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <p className="text-xs text-slate-600 dark:text-slate-400">
            {isAr
              ? 'يجلب المحتوى الفعلي لأي صفحة ويب عامة (http/https) مع حماية كاملة ضد الوصول للشبكات الداخلية، ويستخرج العنوان والعناوين والروابط والنص، ويمكنه تحليلها فعلياً عبر Gemini.'
              : 'Fetches public http/https pages safely (blocking private/loopback networks), extracts title, headings, links, and text, with optional live Gemini analysis.'}
          </p>
          <form onSubmit={handleWebRead} className="space-y-3">
            <input
              type="url"
              required
              dir="ltr"
              value={webUrl}
              onChange={(e) => setWebUrl(e.target.value)}
              placeholder="https://example.com"
              className="w-full min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm font-mono-tabular"
            />
            <input
              type="text"
              value={analysisGoal}
              onChange={(e) => setAnalysisGoal(e.target.value)}
              placeholder={isAr ? 'هدف التحليل (اختياري): لخّص الخدمات، الأسعار، بيانات التواصل...' : 'Optional analysis goal...'}
              className="w-full min-h-[42px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm"
            />
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={analyzeWithGemini}
                  onChange={(e) => setAnalyzeWithGemini(e.target.checked)}
                  className="rounded border-slate-300"
                />
                {isAr ? 'تحليل المحتوى حياً عبر Gemini' : 'Analyze fetched text live with Gemini'}
              </label>
              <button
                type="submit"
                disabled={webBusy}
                className="min-h-[44px] px-5 inline-flex items-center justify-center gap-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-amber-600 text-white disabled:opacity-50"
              >
                {webBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Globe className="w-4 h-4" />}
                {isAr ? 'قراءة وتحليل الصفحة الآن' : 'Read & Analyze'}
              </button>
            </div>
          </form>

          {webError && (
            <div className="text-xs text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg p-3">
              {webError}
            </div>
          )}

          {webResult && (
            <div className="space-y-4 border-t border-slate-200 dark:border-slate-800 pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="font-mono-tabular text-emerald-700 dark:text-emerald-400 font-semibold flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4" />
                  HTTP {webResult.httpStatus} · {webResult.byteLength}B · {webResult.elapsedMs}ms · SHA-256: {webResult.sha256.slice(0, 14)}…
                </div>
                <button
                  type="button"
                  disabled={savingCloud}
                  onClick={() =>
                    handleSaveResultToCloud(
                      `web-report-${Date.now()}.txt`,
                      `URL: ${webResult.finalUrl}\nTitle: ${webResult.title}\nSHA-256: ${webResult.sha256}\n\n${webResult.analysis ? `=== ANALYSIS ===\n${webResult.analysis}\n\n` : ''}=== EXTRACTED TEXT ===\n${webResult.cleanText}`,
                      webResult.sha256,
                      'report'
                    )
                  }
                  className="min-h-[38px] px-3 inline-flex items-center gap-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700"
                >
                  <Save className="w-3.5 h-3.5" />
                  {isAr ? 'حفظ في ملفات السحابة' : 'Save to Cloud Files'}
                </button>
              </div>
              {webResult.title && <h3 className="text-base font-bold">{webResult.title}</h3>}
              {webResult.analysis && (
                <div className="bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/50 rounded-lg p-4 text-sm whitespace-pre-wrap leading-relaxed">
                  {webResult.analysis}
                </div>
              )}
              {webResult.headings.length > 0 && (
                <div className="space-y-1">
                  <div className="text-xs font-bold text-slate-600 dark:text-slate-400">
                    {isAr ? 'العناوين المستخرجة:' : 'Extracted headings:'}
                  </div>
                  <ul className="list-disc list-inside text-xs space-y-0.5 text-slate-700 dark:text-slate-300">
                    {webResult.headings.map((h, i) => (
                      <li key={i}>{h}</li>
                    ))}
                  </ul>
                </div>
              )}
              {webResult.links.length > 0 && (
                <div className="space-y-1">
                  <div className="text-xs font-bold text-slate-600 dark:text-slate-400">
                    {isAr ? 'أبرز الروابط العامة:' : 'Public links:'}
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
                    {webResult.links.map((lk, i) => (
                      <a
                        key={i}
                        href={lk.url}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-400 hover:underline truncate"
                      >
                        <ExternalLink className="w-3 h-3 shrink-0" />
                        <span className="truncate">{lk.text}</span>
                      </a>
                    ))}
                  </div>
                </div>
              )}
              {webResult.forms && webResult.forms.length > 0 && (
                <div className="space-y-1">
                  <div className="text-xs font-bold text-slate-600 dark:text-slate-400">
                    {isAr ? 'النماذج التفاعلية المكتشفة:' : 'Interactive forms discovered:'}
                  </div>
                  <div className="space-y-1.5">
                    {webResult.forms.map((fm, i) => (
                      <div
                        key={i}
                        className="text-[11px] font-mono-tabular p-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                      >
                        {fm.method} {fm.action} · fields: [{fm.fields.join(', ') || '—'}]
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <details className="text-xs">
                <summary className="cursor-pointer font-semibold text-slate-700 dark:text-slate-300">
                  {isAr ? 'عرض النص المستخرج الخام' : 'View extracted plain text'}
                </summary>
                <pre className="mt-2 whitespace-pre-wrap break-words bg-slate-50 dark:bg-slate-950 p-3 rounded-lg border border-slate-200 dark:border-slate-800 max-h-64 overflow-y-auto font-mono-tabular">
                  {webResult.cleanText}
                </pre>
              </details>
            </div>
          )}
        </section>
      )}

      {/* WORKSPACE FILES & SANDBOXED JS RUNNER */}
      {tab === 'workspace' && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <p className="text-xs text-slate-600 dark:text-slate-400">
            {isAr
              ? 'إنشاء وتعديل وقراءة ملفات داخل مساحة العمل المعزولة، مع تشغيل واختبار كود JavaScript فعلياً باستخدام assert() داخل Node vm معزول.'
              : 'Create, edit, and read files inside the isolated Atlas workspace and execute/assert JavaScript inside a sandboxed Node vm.'}
          </p>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              dir="ltr"
              value={wsPath}
              onChange={(e) => setWsPath(e.target.value)}
              placeholder="scripts/example.js"
              className="flex-1 min-h-[42px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-xs font-mono-tabular"
            />
            <div className="flex gap-2">
              <button
                type="button"
                disabled={wsBusy}
                onClick={handleWorkspaceWrite}
                className="min-h-[42px] px-4 inline-flex items-center gap-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700"
              >
                <Save className="w-3.5 h-3.5" />
                {isAr ? 'حفظ الملف' : 'Write File'}
              </button>
              <button
                type="button"
                disabled={wsBusy}
                onClick={handleCodeRun}
                className="min-h-[42px] px-4 inline-flex items-center gap-1.5 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-amber-600 text-white disabled:opacity-50"
              >
                {wsBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                {isAr ? 'تشغيل واختبار JS' : 'Run & Test JS'}
              </button>
            </div>
          </div>
          <textarea
            dir="ltr"
            rows={7}
            value={wsContent}
            onChange={(e) => setWsContent(e.target.value)}
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-xs font-mono-tabular"
          />
          {wsMsg && (
            <div className="text-xs font-mono-tabular p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 break-all">
              {wsMsg}
            </div>
          )}
          {runResult && (
            <div
              className={`text-xs font-mono-tabular p-3.5 rounded-lg border space-y-1.5 ${
                runResult.ok
                  ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900'
                  : 'bg-red-50/70 dark:bg-red-950/30 border-red-200 dark:border-red-900'
              }`}
            >
              <div className="font-bold">
                {runResult.ok ? 'PASS' : 'FAIL'} · assert pass={runResult.assertionsPassed} fail={runResult.assertionsFailed} · {runResult.elapsedMs}ms · return={runResult.returnValue}
              </div>
              {runResult.stdout.length > 0 && <div>stdout: {runResult.stdout.join(' | ')}</div>}
              {runResult.stderr.length > 0 && <div className="text-red-700 dark:text-red-400">stderr: {runResult.stderr.join(' | ')}</div>}
              {runResult.error && <div className="text-red-700 dark:text-red-400">error: {runResult.error}</div>}
            </div>
          )}
          <div className="space-y-2 border-t border-slate-200 dark:border-slate-800 pt-3">
            <div className="flex items-center justify-between text-xs font-bold">
              <span>{isAr ? `ملفات مساحة العمل (${wsFiles.length})` : `Workspace Files (${wsFiles.length})`}</span>
              <button
                type="button"
                onClick={loadWorkspaceFiles}
                className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-400 hover:underline"
              >
                <RefreshCw className="w-3 h-3" />
                {isAr ? 'تحديث' : 'Refresh'}
              </button>
            </div>
            {wsFiles.length === 0 ? (
              <div className="text-xs text-slate-500">{isAr ? 'لا توجد ملفات محفوظة بعد.' : 'No workspace files yet.'}</div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
                {wsFiles.map((f) => (
                  <button
                    key={f.path}
                    type="button"
                    onClick={() => handleWorkspaceRead(f.path)}
                    className="text-start text-xs font-mono-tabular p-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-between gap-2"
                  >
                    <span className="truncate">{f.path}</span>
                    <span className="text-slate-500 shrink-0">{f.sizeBytes}B</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* CODE INSPECTOR */}
      {tab === 'code' && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <p className="text-xs text-slate-600 dark:text-slate-400">
            {isAr
              ? 'فحص حقيقي لسلامة الصياغة (JS/JSON/HTML) والبحث عن أنماط غير آمنة أو مفاتيح مسرّبة بدون تنفيذ الكود على الخادم.'
              : 'Real syntax validation (JS/JSON/HTML) and static security scanning without executing untrusted code.'}
          </p>
          <form onSubmit={handleCodeInspect} className="space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <select
                value={codeFormat}
                onChange={(e) => setCodeFormat(e.target.value as 'javascript' | 'json' | 'html' | 'text')}
                className="min-h-[42px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-xs font-semibold"
              >
                <option value="javascript">JavaScript</option>
                <option value="json">JSON</option>
                <option value="html">HTML</option>
                <option value="text">Text / Config</option>
              </select>
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={fixWithGemini}
                  onChange={(e) => setFixWithGemini(e.target.checked)}
                />
                {isAr ? 'اقتراح إصلاح عبر Gemini' : 'Suggest fix via Gemini'}
              </label>
            </div>
            <textarea
              required
              dir="ltr"
              rows={7}
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value)}
              placeholder={isAr ? 'الصق الكود أو JSON هنا للفحص الفعلي...' : 'Paste JS, JSON, or HTML snippet here...'}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-xs font-mono-tabular"
            />
            <button
              type="submit"
              disabled={codeBusy}
              className="min-h-[44px] px-5 inline-flex items-center gap-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-amber-600 text-white disabled:opacity-50"
            >
              {codeBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Code2 className="w-4 h-4" />}
              {isAr ? 'فحص الكود الآن' : 'Inspect Code'}
            </button>
          </form>

          {codeError && (
            <div className="text-xs text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg p-3">
              {codeError}
            </div>
          )}

          {codeResult && (
            <div className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className={`font-mono-tabular font-bold ${codeResult.verified ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
                  {codeResult.verified ? 'SYNTAX OK' : 'ISSUES DETECTED'} · {codeResult.lines} lines · {codeResult.chars} chars · SHA-256: {codeResult.sha256.slice(0, 14)}…
                </span>
                <button
                  type="button"
                  disabled={savingCloud}
                  onClick={() =>
                    handleSaveResultToCloud(
                      `code-audit-${codeResult.format}-${Date.now()}.txt`,
                      `Format: ${codeResult.format}\nValid: ${codeResult.syntaxValid}\nSHA-256: ${codeResult.sha256}\n\nIssues:\n${codeResult.issues.map((i) => `[${i.severity}] ${i.message}`).join('\n') || 'None'}\n\n${codeResult.aiSuggestion ? `Suggestion:\n${codeResult.aiSuggestion}` : ''}`,
                      codeResult.sha256,
                      'report'
                    )
                  }
                  className="min-h-[36px] px-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold"
                >
                  <Save className="w-3.5 h-3.5" />
                  {isAr ? 'حفظ التقرير' : 'Save report'}
                </button>
              </div>
              {codeResult.issues.length === 0 ? (
                <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-300">
                  {isAr ? 'لا توجد أخطاء صياغة أو تحذيرات أمنية مرصودة.' : 'No syntax errors or security warnings detected.'}
                </div>
              ) : (
                <ul className="space-y-1.5">
                  {codeResult.issues.map((iss, i) => (
                    <li
                      key={i}
                      className={`p-2.5 rounded-lg border ${
                        iss.severity === 'error'
                          ? 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900 text-red-700 dark:text-red-300'
                          : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-300'
                      }`}
                    >
                      [{iss.severity.toUpperCase()}] {iss.message}
                    </li>
                  ))}
                </ul>
              )}
              {codeResult.aiSuggestion && (
                <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 whitespace-pre-wrap leading-relaxed text-sm">
                  {codeResult.aiSuggestion}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* SHA-256 CHECKSUM */}
      {tab === 'checksum' && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <p className="text-xs text-slate-600 dark:text-slate-400">
            {isAr
              ? 'حساب بصمة SHA-256 حقيقية على الخادم للتحقق من سلامة الملفات والنسخ الاحتياطية.'
              : 'Computes a real server-side SHA-256 digest to verify file and backup integrity.'}
          </p>
          <form onSubmit={handleChecksum} className="space-y-3">
            <textarea
              required
              rows={5}
              value={hashInput}
              onChange={(e) => setHashInput(e.target.value)}
              placeholder={isAr ? 'أدخل النص أو JSON المراد التحقق من سلامته...' : 'Paste text or JSON content...'}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-xs font-mono-tabular"
            />
            <button
              type="submit"
              disabled={hashBusy}
              className="min-h-[44px] px-5 inline-flex items-center gap-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-amber-600 text-white disabled:opacity-50"
            >
              {hashBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Hash className="w-4 h-4" />}
              {isAr ? 'توليد البصمة' : 'Compute SHA-256'}
            </button>
          </form>
          {hashResult && (
            <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1 text-xs font-mono-tabular break-all">
              <div>Bytes: {hashResult.byteLength}</div>
              <div className="font-bold text-emerald-700 dark:text-emerald-400">SHA-256: {hashResult.sha256}</div>
              <div className="text-slate-500">Time: {hashResult.executedAt}</div>
            </div>
          )}
        </section>
      )}

      {/* DEEP DIAGNOSTICS */}
      {tab === 'diagnostics' && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-5">
          {/* Live Boot Self-Diagnostics Report (Real HTTP Status Codes) */}
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold">
                  {isAr ? 'نتائج الاختبار الذاتي الحي من الخادم (HTTP Status Codes)' : 'Live Server Self-Diagnostics (HTTP Status Codes)'}
                </h3>
                <p className="text-[11px] text-slate-500 font-mono-tabular">
                  {bootDiag?.checkedAt ? `${isAr ? 'آخر فحص:' : 'Checked:'} ${bootDiag.checkedAt}` : isAr ? 'جاري التحميل...' : 'Loading...'}
                </p>
              </div>
              <button
                type="button"
                disabled={bootDiagBusy}
                onClick={handleRerunBootDiagnostics}
                className="min-h-[38px] px-4 inline-flex items-center justify-center gap-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 disabled:opacity-50"
              >
                {bootDiagBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                {isAr ? 'إعادة فحص جميع الأدوات' : 'Re-run All Checks'}
              </button>
            </div>

            {bootDiag && bootDiag.checks.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs font-mono-tabular">
                {bootDiag.checks.map((chk, idx) => (
                  <div
                    key={idx}
                    className={`p-3 rounded-lg border space-y-1 ${
                      chk.ok
                        ? 'bg-emerald-50/50 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-900'
                        : 'bg-red-50/50 dark:bg-red-950/20 border-red-200 dark:border-red-900'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 font-bold">
                      <span className="inline-flex items-center gap-1.5">
                        {chk.ok ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        ) : (
                          <XCircle className="w-3.5 h-3.5 text-red-600 dark:text-red-400 shrink-0" />
                        )}
                        {chk.name}
                      </span>
                      <span className="text-[11px] shrink-0">
                        {chk.httpStatus ? `HTTP ${chk.httpStatus} · ` : ''}
                        {chk.latencyMs}ms
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-400 break-words">{chk.detail}</div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="border-t border-slate-200 dark:border-slate-800 pt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={pingGemini}
                onChange={(e) => setPingGemini(e.target.checked)}
              />
              {isAr ? 'إجراء اختبار حي مباشر لنموذج Gemini' : 'Include live Gemini ping test'}
            </label>
            <button
              type="button"
              disabled={diagBusy}
              onClick={handleDeepDiag}
              className="min-h-[44px] px-5 inline-flex items-center justify-center gap-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-amber-600 text-white disabled:opacity-50"
            >
              {diagBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Activity className="w-4 h-4" />}
              {isAr ? 'تشغيل الفحص التشخيصي العميق' : 'Run Deep Diagnostics'}
            </button>
          </div>
          {diagError && (
            <div className="text-xs text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg p-3">
              {diagError}
            </div>
          )}
          {diagResult && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs font-mono-tabular">
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                <div className="font-bold">Resend Email</div>
                <div className={diagResult.resendConfigured ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}>
                  {diagResult.resendConfigured ? `Configured (${diagResult.resendSender})` : 'Not configured (RESEND_API_KEY missing)'}
                </div>
              </div>
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                <div className="font-bold">Tavily Search</div>
                <div className={diagResult.tavilyConfigured ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}>
                  {diagResult.tavilyConfigured ? 'Configured' : 'Optional — TAVILY_API_KEY not set'}
                </div>
              </div>
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                <div className="font-bold">Wikipedia API</div>
                <div className={diagResult.wikipedia.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}>
                  {diagResult.wikipedia.ok ? `OK (${diagResult.wikipedia.latencyMs}ms)` : `FAIL (${diagResult.wikipedia.error || diagResult.wikipedia.status})`}
                </div>
              </div>
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                <div className="font-bold">DuckDuckGo API</div>
                <div className={diagResult.duckduckgo.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}>
                  {diagResult.duckduckgo.ok ? `OK (${diagResult.duckduckgo.latencyMs}ms)` : `FAIL (${diagResult.duckduckgo.error || diagResult.duckduckgo.status})`}
                </div>
              </div>
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                <div className="font-bold">Google Search 429 Cooldown</div>
                <div>{diagResult.googleSearchCooldownSec > 0 ? `${diagResult.googleSearchCooldownSec}s remaining` : 'Ready (0s)'}</div>
              </div>
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                <div className="font-bold">Server / DB</div>
                <div>{diagResult.memoryRssMb} MB · Up {diagResult.uptimeSeconds}s · {diagResult.firebaseProjectId || '—'}</div>
              </div>
              {diagResult.geminiPing && (
                <div className="md:col-span-2 p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                  <div className="font-bold">Gemini Live Ping</div>
                  <div className={diagResult.geminiPing.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}>
                    {diagResult.geminiPing.ok
                      ? `OK (${diagResult.geminiPing.latencyMs}ms): ${diagResult.geminiPing.sample}`
                      : `FAILED (${diagResult.geminiPing.latencyMs}ms): ${diagResult.geminiPing.error}`}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
