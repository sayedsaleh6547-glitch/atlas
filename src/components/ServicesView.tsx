import { useState } from 'react';
import { Copy, Loader2, Sparkles, Trash2 } from 'lucide-react';
import { getAuthToken } from '../firebase';
import {
  bumpAiRequestCount,
  createServiceOutput,
  deleteServiceOutput,
} from '../lib/dbService';
import { SERVICE_MODULES } from '../lib/constants';
import type { Language, ServiceModuleKey, ServiceOutput } from '../types';

interface ServicesViewProps {
  uid: string;
  language: Language;
  outputs: ServiceOutput[];
  onRefresh: () => Promise<void>;
}

export function ServicesView({ uid, language, outputs, onRefresh }: ServicesViewProps) {
  const isAr = language === 'ar';
  const [selectedKey, setSelectedKey] = useState<ServiceModuleKey>('business_automation');
  const [title, setTitle] = useState('');
  const [inputPrompt, setInputPrompt] = useState('');
  const [running, setRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const activeModule = SERVICE_MODULES.find((m) => m.key === selectedKey) || SERVICE_MODULES[0];
  const moduleOutputs = outputs.filter((o) => o.moduleKey === selectedKey);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !inputPrompt.trim()) return;
    setErrorMsg('');
    setRunning(true);
    try {
      const token = await getAuthToken();
      const resp = await fetch('/api/atlas/service-module', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          moduleKey: selectedKey,
          title: title.trim(),
          inputPrompt: inputPrompt.trim(),
          language,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Generation failed');

      await createServiceOutput(uid, {
        moduleKey: selectedKey,
        title: title.trim(),
        inputPrompt: inputPrompt.trim(),
        outputText: data.outputText,
        agentId: activeModule.agentCode,
      });
      await bumpAiRequestCount(uid);
      setTitle('');
      setInputPrompt('');
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  const copyText = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 dark:border-slate-800 pb-5 space-y-1">
        <h1 className="text-2xl font-bold">
          {isAr ? 'وحدات الخدمات الرقمية والأعمال (A–G)' : 'Business & Digital Service Modules (A–G)'}
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          {isAr
            ? 'اختر الوحدة المطلوبة لإنتاج مسودات عملية وحفظها في قاعدة البيانات للمراجعة قبل أي نشر خارجي.'
            : 'Choose a module to generate practical drafts persisted in Firestore for review before publishing.'}
        </p>
      </div>

      {/* Module Selector Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {SERVICE_MODULES.map((m) => {
          const active = m.key === selectedKey;
          return (
            <button
              key={m.key}
              type="button"
              onClick={() => setSelectedKey(m.key)}
              className={`text-start p-4 rounded-xl border transition-colors min-h-[96px] ${
                active
                  ? 'bg-slate-900 dark:bg-amber-600 text-white border-slate-900 dark:border-amber-600'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-slate-400 dark:hover:border-slate-600'
              }`}
            >
              <div className="text-xs font-mono-tabular opacity-75 mb-1">
                {m.code} · {m.agentCode}
              </div>
              <div className="text-sm font-bold">{isAr ? m.titleAr : m.titleEn}</div>
            </button>
          );
        })}
      </div>

      {/* Active Generator Form */}
      <form
        onSubmit={handleGenerate}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
      >
        <div>
          <h2 className="text-base font-bold">
            {activeModule.code}. {isAr ? activeModule.titleAr : activeModule.titleEn}
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
            {isAr ? activeModule.descAr : activeModule.descEn}
          </p>
        </div>

        <input
          type="text"
          required
          placeholder={isAr ? 'عنوان المخرج (مثال: تقويم محتوى رمضان)' : 'Output title'}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="w-full min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm"
        />
        <textarea
          required
          rows={4}
          placeholder={isAr ? activeModule.placeholderAr : activeModule.placeholderEn}
          value={inputPrompt}
          onChange={(e) => setInputPrompt(e.target.value)}
          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-sm leading-relaxed"
        />
        {errorMsg && (
          <p className="text-xs text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 rounded-lg p-3">
            {errorMsg}
          </p>
        )}
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={running}
            className="min-h-[44px] px-5 inline-flex items-center gap-2 text-sm font-semibold rounded-lg bg-slate-900 dark:bg-amber-600 text-white disabled:opacity-50"
          >
            {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
            {running
              ? isAr
                ? 'جاري الإنشاء...'
                : 'Generating...'
              : isAr
              ? 'إنشاء وحفظ كمسودة'
              : 'Generate & save draft'}
          </button>
        </div>
      </form>

      {/* Saved Outputs */}
      <section className="space-y-3">
        <h3 className="text-base font-bold">
          {isAr
            ? `المسودات المحفوظة (${moduleOutputs.length})`
            : `Saved drafts (${moduleOutputs.length})`}
        </h3>
        {moduleOutputs.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400 py-6 text-center bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
            {isAr ? 'لا توجد مسودات محفوظة لهذه الوحدة بعد.' : 'No drafts saved for this module yet.'}
          </p>
        ) : (
          moduleOutputs.map((out) => (
            <article
              key={out.id}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h4 className="text-sm font-bold">{out.title}</h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                    {out.status} · {out.agentId}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => copyText(out.id, out.outputText)}
                    className="min-h-[36px] px-3 inline-flex items-center gap-1 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    {copiedId === out.id ? (isAr ? 'تم النسخ' : 'Copied') : isAr ? 'نسخ' : 'Copy'}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await deleteServiceOutput(uid, out.id);
                      await onRefresh();
                    }}
                    className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-red-600"
                    aria-label="Delete draft"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
              <pre className="text-xs whitespace-pre-wrap leading-relaxed font-sans bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-4 max-h-96 overflow-y-auto">
                {out.outputText}
              </pre>
            </article>
          ))
        )}
      </section>
    </div>
  );
}
