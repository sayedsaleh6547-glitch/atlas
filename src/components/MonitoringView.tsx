import { useState } from 'react';
import { ExternalLink, Loader2, Mail, Plus, RefreshCw, Search, Trash2 } from 'lucide-react';
import { getAuthToken } from '../firebase';
import {
  createScheduleJob,
  deleteScheduleJob,
  updateScheduleJob,
} from '../lib/dbService';
import type {
  AuditLog,
  EmailReportEntry,
  Language,
  ScheduleJob,
  SearchAttempt,
  SearchSource,
  ServerHealth,
} from '../types';

interface MonitoringViewProps {
  uid: string;
  language: Language;
  health: ServerHealth | null;
  onRefreshHealth: () => Promise<void>;
  schedules: ScheduleJob[];
  auditLogs: AuditLog[];
  aiRequestsCount: number;
  emailReports: EmailReportEntry[];
  onRefresh: () => Promise<void>;
  onSendReport: (params: {
    actionName: string;
    doingNow: string;
    completed: string;
    remaining: string;
    details?: string;
    errorReason?: string;
  }) => Promise<EmailReportEntry>;
}

export function MonitoringView({
  uid,
  language,
  health,
  onRefreshHealth,
  schedules,
  auditLogs,
  aiRequestsCount,
  emailReports,
  onRefresh,
  onSendReport,
}: MonitoringViewProps) {
  const isAr = language === 'ar';

  const [testingEmail, setTestingEmail] = useState(false);
  const [emailTestResult, setEmailTestResult] = useState<EmailReportEntry | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchOutput, setSearchOutput] = useState<{
    answer?: string;
    sources: SearchSource[];
    providerUsed?: string;
    attempts: SearchAttempt[];
    error?: string;
  } | null>(null);

  const [sTitle, setSTitle] = useState('');
  const [sPrompt, setSPrompt] = useState('');
  const [sCadence, setSCadence] = useState<ScheduleJob['cadence']>('daily');
  const [sNextLabel, setSNextLabel] = useState('');

  const handleTestEmail = async () => {
    setTestingEmail(true);
    setEmailTestResult(null);
    try {
      const res = await onSendReport({
        actionName: 'اختبار البريد الإلكتروني التجريبي',
        doingNow: 'اختبار توصيل تقارير أطلس إلى novaai.digital123s@gmail.com.',
        completed: 'تم تنفيذ طلب الاختبار من لوحة التقارير.',
        remaining: 'تأكيد وصول الرسالة الفعلية إلى صندوق الوارد.',
      });
      setEmailTestResult(res);
    } finally {
      setTestingEmail(false);
    }
  };

  const handleTestSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    setSearching(true);
    setSearchOutput(null);
    try {
      const token = await getAuthToken();
      const resp = await fetch('/api/atlas/search', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ query: searchQuery.trim(), language }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setSearchOutput({
          sources: [],
          attempts: data.attempts || [],
          error: data.error || 'فشل البحث',
        });
      } else {
        setSearchOutput({
          answer: data.answer,
          sources: data.sources || [],
          providerUsed: data.providerUsed,
          attempts: data.attempts || [],
        });
      }
    } catch (err) {
      setSearchOutput({
        sources: [],
        attempts: [],
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSearching(false);
    }
  };

  const handleAddSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sTitle.trim() || !sPrompt.trim()) return;
    await createScheduleJob(uid, {
      title: sTitle.trim(),
      description: '',
      agentId: 'automation_agent',
      prompt: sPrompt.trim(),
      cadence: sCadence,
      nextRunLabel: sNextLabel.trim() || sCadence,
      enabled: true,
      requiresApproval: true,
    });
    setSTitle('');
    setSPrompt('');
    setSNextLabel('');
    await onRefresh();
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold">
            {isAr ? 'التقارير، البحث، والجدولة' : 'Reports, Search & Schedules'}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {isAr
              ? 'فحص حقيقي لحالة الخادم، سجل تقارير البريد الإلكتروني، اختبار البحث الموثق، والجدولة وسجل التدقيق.'
              : 'Live server health, email report log, grounded search test, schedules, and immutable audit trail.'}
          </p>
        </div>
        <button
          type="button"
          onClick={onRefreshHealth}
          className="min-h-[42px] px-4 inline-flex items-center gap-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700"
        >
          <RefreshCw className="w-4 h-4" />
          {isAr ? 'تحديث الفحص' : 'Refresh check'}
        </button>
      </div>

      {/* Live Health Metrics (no Telegram exposed) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {isAr ? 'حالة الخادم' : 'Server status'}
          </div>
          <div className="text-lg font-bold font-mono-tabular">
            {health?.status === 'ok' ? 'OK' : 'Checking'}
          </div>
          <div className="text-xs text-slate-500 font-mono-tabular">
            {health ? `Node ${health.nodeVersion}` : '—'}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {isAr ? 'الذاكرة المستخدمة' : 'Memory RSS'}
          </div>
          <div className="text-lg font-bold font-mono-tabular">
            {health ? `${health.memoryRssMb} MB` : '—'}
          </div>
          <div className="text-xs text-slate-500 font-mono-tabular">
            {health ? `Uptime ${health.uptimeSeconds}s` : '—'}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {isAr ? 'طلبات الذكاء الاصطناعي' : 'AI requests logged'}
          </div>
          <div className="text-lg font-bold font-mono-tabular">{aiRequestsCount}</div>
          <div className="text-xs text-slate-500 font-mono-tabular">
            {health?.model || 'gemini-helium'}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {isAr ? 'حالة بريد Resend' : 'Resend email'}
          </div>
          <div className="text-lg font-bold">
            {health?.emailConfigured
              ? isAr
                ? 'جاهز'
                : 'Ready'
              : isAr
              ? 'ينتظر RESEND_API_KEY'
              : 'Needs secret'}
          </div>
          <div className="text-xs text-slate-500 font-mono-tabular truncate">
            {health?.reportEmail || 'novaai.digital123s@gmail.com'}
          </div>
        </div>
      </div>

      {/* Email Reporting Section (Resend only) */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <h2 className="text-base font-bold flex items-center gap-2">
              <Mail className="w-4 h-4 text-amber-700 dark:text-amber-400" />
              {isAr
                ? 'تقارير البريد عبر Resend فقط (novaai.digital123s@gmail.com)'
                : 'Resend Email Reports (novaai.digital123s@gmail.com)'}
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              {isAr
                ? 'Resend هي قناة البريد الرسمية للتقارير والتنبيهات. لا يُسجّل أي بريد كمُرسل إلا عند تأكيد Resend الفعلي.'
                : 'Resend is the sole official email channel. Delivery is never marked sent without provider confirmation.'}
            </p>
          </div>
          <button
            type="button"
            disabled={testingEmail}
            onClick={handleTestEmail}
            className="min-h-[42px] px-4 inline-flex items-center gap-1.5 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-amber-600 text-white disabled:opacity-50 whitespace-nowrap"
          >
            {testingEmail && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {isAr ? 'إرسال إيميل تجريبي' : 'Send test email'}
          </button>
        </div>

        {emailTestResult && (
          <div
            className={`text-xs rounded-lg p-3 border ${
              emailTestResult.sent
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-300'
                : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900 text-red-700 dark:text-red-400'
            }`}
          >
            {emailTestResult.sent
              ? isAr
                ? `تم الإرسال الفعلي إلى ${emailTestResult.to} — العنوان: ${emailTestResult.subject}`
                : `Delivered to ${emailTestResult.to} — Subject: ${emailTestResult.subject}`
              : isAr
              ? `فشل الإرسال الفعلي: ${emailTestResult.error}`
              : `Actual delivery failed: ${emailTestResult.error}`}
          </div>
        )}

        {emailReports.length > 0 && (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800 pt-2 max-h-60 overflow-y-auto">
            {emailReports.map((rep) => (
              <div key={rep.id} className="py-2.5 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {rep.subject}
                  </div>
                  {rep.error && (
                    <div className="text-red-600 dark:text-red-400 mt-0.5">{rep.error}</div>
                  )}
                </div>
                <span className={`font-mono-tabular shrink-0 font-semibold ${rep.sent ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
                  {rep.sent ? (isAr ? 'تم الإرسال' : 'SENT') : isAr ? 'فشل' : 'FAILED'}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Search Chain Verification Tool */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="space-y-1">
          <h2 className="text-base font-bold flex items-center gap-2">
            <Search className="w-4 h-4 text-amber-700 dark:text-amber-400" />
            {isAr
              ? 'اختبار البحث الموثّق (Tavily ← Google Search ← ويكيبيديا ← DuckDuckGo)'
              : 'Grounded Search Test (Tavily → Google Search → Wikipedia → DuckDuckGo)'}
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            {isAr
              ? 'تم إصلاح تكرار خطأ 429 عبر تهدئة تلقائية وبدائل مجانية حية (ويكيبيديا وDuckDuckGo) مع ذكر رابط كل مصدر وإزالة التكرار.'
              : 'Repaired 429 rate-limit loops with automatic cooldown and free live Wikipedia & DuckDuckGo fallbacks with deduplicated citations.'}
          </p>
        </div>

        <form onSubmit={handleTestSearch} className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={
              isAr ? 'مثال: ما هو الذكاء الاصطناعي أو أحدث أخبار ديسمبر 2026؟' : 'Ask a factual or recent question...'
            }
            className="flex-1 min-h-[42px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm"
          />
          <button
            type="submit"
            disabled={searching}
            className="min-h-[42px] px-5 inline-flex items-center justify-center gap-1.5 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-amber-600 text-white disabled:opacity-50 whitespace-nowrap"
          >
            {searching && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {isAr ? 'اختبار البحث' : 'Test search'}
          </button>
        </form>

        {searchOutput && (
          <div className="space-y-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
            {searchOutput.attempts.length > 0 && (
              <div className="space-y-1 text-xs font-mono-tabular">
                {searchOutput.attempts.map((a, idx) => (
                  <div key={idx} className={a.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}>
                    {a.provider}: {a.ok ? `OK (${a.sourceCount} sources)` : `FAILED — ${a.error}`}
                  </div>
                ))}
              </div>
            )}
            {searchOutput.error && (
              <p className="text-xs text-red-700 dark:text-red-400">{searchOutput.error}</p>
            )}
            {searchOutput.answer && (
              <div className="text-sm whitespace-pre-wrap leading-relaxed text-slate-800 dark:text-slate-200">
                {searchOutput.answer}
              </div>
            )}
            {searchOutput.sources.length > 0 && (
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1">
                <div className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                  {isAr ? 'المصادر الموثقة:' : 'Verified sources:'}
                </div>
                {searchOutput.sources.map((src, i) => (
                  <a
                    key={i}
                    href={src.url}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-400 hover:underline truncate"
                  >
                    <ExternalLink className="w-3 h-3 shrink-0" />
                    <span className="truncate">
                      [{src.provider}] {src.title}
                    </span>
                  </a>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Scheduler Registry */}
      <section className="space-y-4">
        <h2 className="text-base font-bold">
          {isAr ? 'سجل المهام المجدولة والأتمتة' : 'Scheduled Workflows Registry'}
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {isAr
            ? 'تنبيه أمانة تقنية: الاستضافات المجانية تتوقف عند عدم النشاط، لذا لا يعمل الجدول تلقائياً 24/7 بدون منبه خارجي مجاني مثل GitHub Actions Cron.'
            : 'Honest free-tier limit: free containers scale to zero when idle. Pair this registry with a free GitHub Actions cron if 24/7 runs are required.'}
        </p>
        <form
          onSubmit={handleAddSchedule}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 grid grid-cols-1 md:grid-cols-3 gap-3"
        >
          <input type="text" required placeholder={isAr ? 'اسم المهمة الدورية' : 'Workflow title'} value={sTitle} onChange={(e) => setSTitle(e.target.value)} className="min-h-[42px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm" />
          <select value={sCadence} onChange={(e) => setSCadence(e.target.value as ScheduleJob['cadence'])} className="min-h-[42px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm">
            <option value="daily">{isAr ? 'يومياً' : 'Daily'}</option>
            <option value="weekly">{isAr ? 'أسبوعياً' : 'Weekly'}</option>
            <option value="monthly">{isAr ? 'شهرياً' : 'Monthly'}</option>
            <option value="hourly">{isAr ? 'كل ساعة' : 'Hourly'}</option>
            <option value="once">{isAr ? 'مرة واحدة' : 'Once'}</option>
          </select>
          <input type="text" placeholder={isAr ? 'موعد التشغيل (مثال: 09:00 صباحاً)' : 'Next run label'} value={sNextLabel} onChange={(e) => setSNextLabel(e.target.value)} className="min-h-[42px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm" />
          <input type="text" required placeholder={isAr ? 'تعليمات المهمة' : 'Task prompt'} value={sPrompt} onChange={(e) => setSPrompt(e.target.value)} className="md:col-span-2 min-h-[42px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm" />
          <button type="submit" className="min-h-[42px] px-4 inline-flex items-center justify-center gap-1.5 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-amber-600 text-white">
            <Plus className="w-4 h-4" />
            {isAr ? 'إضافة جدول' : 'Add schedule'}
          </button>
        </form>

        <div className="divide-y divide-slate-200 dark:divide-slate-800 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
          {schedules.length === 0 ? (
            <p className="p-6 text-center text-xs text-slate-500">
              {isAr ? 'لا توجد مهام مجدولة بعد.' : 'No scheduled workflows yet.'}
            </p>
          ) : (
            schedules.map((s) => (
              <div key={s.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold">{s.title}</div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                    {s.cadence} · {s.nextRunLabel} · {s.enabled ? 'enabled' : 'paused'} · runs: {s.runCount}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      await updateScheduleJob(s.id, { enabled: !s.enabled });
                      await onRefresh();
                    }}
                    className="min-h-[36px] px-3 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700"
                  >
                    {s.enabled ? (isAr ? 'إيقاف' : 'Pause') : isAr ? 'تفعيل' : 'Enable'}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await deleteScheduleJob(uid, s.id);
                      await onRefresh();
                    }}
                    className="p-2 text-slate-500 hover:text-red-600"
                    aria-label="Delete schedule"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      {/* Immutable Audit Trail */}
      <section className="space-y-3">
        <h2 className="text-base font-bold">
          {isAr ? `سجل التدقيق غير القابل للتعديل (${auditLogs.length})` : `Immutable Audit Trail (${auditLogs.length})`}
        </h2>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800 max-h-96 overflow-y-auto">
          {auditLogs.length === 0 ? (
            <p className="p-6 text-center text-xs text-slate-500">
              {isAr ? 'لا توجد أحداث مسجلة بعد.' : 'No audit events recorded yet.'}
            </p>
          ) : (
            auditLogs.map((log) => (
              <div key={log.id} className="px-4 py-3 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                <span className="text-slate-800 dark:text-slate-200">{log.summary}</span>
                <span className="font-mono-tabular text-slate-500 dark:text-slate-400 shrink-0">
                  {log.actorType} · {log.eventType} · {log.severity}
                </span>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
