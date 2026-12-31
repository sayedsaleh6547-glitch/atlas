import { useState } from 'react';
import { Download, Plus, Trash2 } from 'lucide-react';
import {
  createCloudFile,
  createKnowledgeDoc,
  deleteCloudFile,
  deleteKnowledgeDoc,
  seedInitialKnowledge,
} from '../lib/dbService';
import { isSafeHttpUrl } from '../lib/validation';
import type { CloudFile, KnowledgeDoc, KnowledgeDocType, Language } from '../types';

interface KnowledgeFilesViewProps {
  uid: string;
  language: Language;
  knowledge: KnowledgeDoc[];
  files: CloudFile[];
  onRefresh: () => Promise<void>;
}

export function KnowledgeFilesView({
  uid,
  language,
  knowledge,
  files,
  onRefresh,
}: KnowledgeFilesViewProps) {
  const isAr = language === 'ar';
  const [subTab, setSubTab] = useState<'knowledge' | 'files'>('knowledge');
  const [search, setSearch] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Knowledge form
  const [kbTitle, setKbTitle] = useState('');
  const [kbType, setKbType] = useState<KnowledgeDocType>('memory');
  const [kbVersion, setKbVersion] = useState('1.0.0');
  const [kbCategory, setKbCategory] = useState('');
  const [kbTags, setKbTags] = useState('');
  const [kbContent, setKbContent] = useState('');
  const [kbReviewed, setKbReviewed] = useState(false);

  // Cloud file form
  const [fileName, setFileName] = useState('');
  const [fileCat, setFileCat] = useState<CloudFile['category']>('document');
  const [provider, setProvider] = useState<CloudFile['storageProvider']>('google_drive');
  const [externalUrl, setExternalUrl] = useState('');
  const [contentText, setContentText] = useState('');

  const handleSaveKnowledge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!kbTitle.trim() || !kbContent.trim()) return;
    await createKnowledgeDoc(uid, {
      title: kbTitle.trim(),
      docType: kbType,
      version: kbVersion.trim() || '1.0.0',
      category: kbCategory.trim() || 'General',
      content: kbContent.trim(),
      tags: kbTags.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 10),
      securityReviewed: kbReviewed,
      approvedByOwner: kbReviewed,
    });
    setKbTitle('');
    setKbContent('');
    setKbTags('');
    setKbReviewed(false);
    await onRefresh();
  };

  const handleSaveFile = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!fileName.trim()) return;
    if (externalUrl.trim() && !isSafeHttpUrl(externalUrl.trim())) {
      setErrorMsg(isAr ? 'الرابط الخارجي غير صالح.' : 'External URL must use http:// or https://');
      return;
    }
    const textVal = contentText.trim();
    const bytes = new Blob([textVal]).size;
    await createCloudFile(uid, {
      fileName: fileName.trim(),
      category: fileCat,
      storageProvider: textVal && provider === 'firestore_inline' ? 'firestore_inline' : provider,
      mimeType: fileName.endsWith('.json') ? 'application/json' : 'text/plain',
      sizeBytes: bytes,
      contentText: textVal.slice(0, 24000),
      externalUrl: externalUrl.trim(),
      version: '1.0',
      checksum: `len:${bytes}`,
    });
    setFileName('');
    setExternalUrl('');
    setContentText('');
    await onRefresh();
  };

  const handleDownloadFile = (f: CloudFile) => {
    const blob = new Blob([f.contentText || f.externalUrl], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = f.fileName;
    a.click();
    URL.revokeObjectURL(url);
  };

  const totalInlineBytes = files.reduce((acc, f) => acc + (f.sizeBytes || 0), 0);
  const q = search.trim().toLowerCase();
  const filteredKb = knowledge.filter(
    (k) => !q || k.title.toLowerCase().includes(q) || k.content.toLowerCase().includes(q)
  );
  const filteredFiles = files.filter(
    (f) => !q || f.fileName.toLowerCase().includes(q) || f.category.toLowerCase().includes(q)
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold">
            {isAr ? 'الذاكرة والمهارات ومدير الملفات السحابي' : 'Memory, Skills & Cloud Storage'}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {isAr
              ? 'حفظ الذاكرة الدائمة والمهارات بإصدارات ومراجعة أمنية، وفهرسة ملفات Google Drive أو Nextcloud بدون الاعتماد على ذاكرة الهاتف.'
              : 'Persistent versioned memory & skills plus cloud file index (Google Drive / Nextcloud / inline backups).'}
          </p>
        </div>

        {knowledge.length === 0 && (
          <button
            type="button"
            onClick={async () => {
              await seedInitialKnowledge(uid);
              await onRefresh();
            }}
            className="min-h-[40px] px-4 text-xs font-semibold rounded-lg border border-amber-600/40 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300"
          >
            {isAr ? 'إضافة ذاكرة البداية' : 'Seed starter memory'}
          </button>
        )}
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg w-fit">
          <button
            type="button"
            onClick={() => setSubTab('knowledge')}
            className={`px-3.5 py-1.5 min-h-[38px] text-xs font-semibold rounded-md ${
              subTab === 'knowledge' ? 'bg-white dark:bg-slate-800 shadow-sm' : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {isAr ? `الذاكرة والمهارات (${knowledge.length})` : `Memory & Skills (${knowledge.length})`}
          </button>
          <button
            type="button"
            onClick={() => setSubTab('files')}
            className={`px-3.5 py-1.5 min-h-[38px] text-xs font-semibold rounded-md ${
              subTab === 'files' ? 'bg-white dark:bg-slate-800 shadow-sm' : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {isAr ? `الملفات السحابية (${files.length})` : `Cloud Files (${files.length})`}
          </button>
        </div>
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={isAr ? 'بحث في الذاكرة أو الملفات...' : 'Search memory or files...'}
          className="min-h-[42px] sm:w-64 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
        />
      </div>

      {subTab === 'knowledge' ? (
        <div className="space-y-6">
          <form
            onSubmit={handleSaveKnowledge}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 grid grid-cols-1 md:grid-cols-3 gap-3"
          >
            <input type="text" required placeholder={isAr ? 'العنوان *' : 'Title *'} value={kbTitle} onChange={(e) => setKbTitle(e.target.value)} className="md:col-span-2 min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm" />
            <select value={kbType} onChange={(e) => setKbType(e.target.value as KnowledgeDocType)} className="min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm">
              <option value="memory">{isAr ? 'ذاكرة دائمة' : 'Memory'}</option>
              <option value="skill">{isAr ? 'مهارة قابلة لإعادة الاستخدام' : 'Skill'}</option>
              <option value="workflow">{isAr ? 'مسار عمل معتمد' : 'Workflow'}</option>
              <option value="documentation">{isAr ? 'توثيق' : 'Documentation'}</option>
              <option value="archive">{isAr ? 'أرشيف' : 'Archive'}</option>
            </select>
            <input type="text" placeholder={isAr ? 'الإصدار (1.0.0)' : 'Version'} value={kbVersion} onChange={(e) => setKbVersion(e.target.value)} className="min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm font-mono-tabular" />
            <input type="text" placeholder={isAr ? 'التصنيف' : 'Category'} value={kbCategory} onChange={(e) => setKbCategory(e.target.value)} className="min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm" />
            <input type="text" placeholder={isAr ? 'وسوم مفصولة بفاصلة' : 'Tags (comma-separated)'} value={kbTags} onChange={(e) => setKbTags(e.target.value)} className="min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm" />
            <textarea required rows={3} placeholder={isAr ? 'محتوى الذاكرة أو المهارة...' : 'Knowledge or skill content...'} value={kbContent} onChange={(e) => setKbContent(e.target.value)} className="md:col-span-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-sm" />
            <div className="md:col-span-3 flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                <input type="checkbox" checked={kbReviewed} onChange={(e) => setKbReviewed(e.target.checked)} />
                {isAr ? 'تمت المراجعة الأمنية وموافقة المالك' : 'Security reviewed & owner approved'}
              </label>
              <button type="submit" className="min-h-[42px] px-5 inline-flex items-center gap-1.5 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-amber-600 text-white">
                <Plus className="w-4 h-4" />
                {isAr ? 'حفظ في قاعدة المعرفة' : 'Save entry'}
              </button>
            </div>
          </form>

          <div className="space-y-3">
            {filteredKb.map((k) => (
              <article key={k.id} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold">{k.title}</h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                      {k.docType} · v{k.version} · {k.category} ·{' '}
                      {k.securityReviewed ? (isAr ? 'مراجعة أمنية' : 'Reviewed') : isAr ? 'قيد المراجعة' : 'Unreviewed'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await deleteKnowledgeDoc(uid, k.id);
                      await onRefresh();
                    }}
                    className="p-2 text-slate-500 hover:text-red-600"
                    aria-label="Delete knowledge doc"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
                <p className="text-xs whitespace-pre-wrap leading-relaxed text-slate-700 dark:text-slate-300">
                  {k.content}
                </p>
              </article>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          <p className="text-xs text-slate-600 dark:text-slate-400">
            {isAr ? 'المساحة النصية المفهرسة حالياً:' : 'Indexed inline text storage:'}{' '}
            <span className="font-mono-tabular font-semibold">{(totalInlineBytes / 1024).toFixed(1)} KB</span>
            <span aria-hidden="true"> · </span>
            {isAr
              ? 'Google Drive المجاني: 15 GB مشتركة مع الحساب المركزي (مرجع/رفع يدوي أو OAuth مستقبلي).'
              : 'Google Drive free tier: 15 GB shared (manual upload or future OAuth sync).'}
          </p>

          <form
            onSubmit={handleSaveFile}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 grid grid-cols-1 md:grid-cols-3 gap-3"
          >
            <input type="text" required placeholder={isAr ? 'اسم الملف (مثل: backup.json)' : 'File name'} value={fileName} onChange={(e) => setFileName(e.target.value)} className="min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm" />
            <select value={fileCat} onChange={(e) => setFileCat(e.target.value as CloudFile['category'])} className="min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm">
              <option value="document">{isAr ? 'مستند' : 'Document'}</option>
              <option value="backup">{isAr ? 'نسخة احتياطية' : 'Backup'}</option>
              <option value="report">{isAr ? 'تقرير' : 'Report'}</option>
              <option value="config">{isAr ? 'إعدادات' : 'Config'}</option>
              <option value="skill">{isAr ? 'مهارة' : 'Skill'}</option>
              <option value="archive">{isAr ? 'أرشيف' : 'Archive'}</option>
            </select>
            <select value={provider} onChange={(e) => setProvider(e.target.value as CloudFile['storageProvider'])} className="min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm">
              <option value="google_drive">Google Drive (ref)</option>
              <option value="nextcloud_ref">Nextcloud / ownCloud (ref)</option>
              <option value="firestore_inline">Firestore Inline (&le;24KB)</option>
              <option value="export_bundle">Export Bundle</option>
            </select>
            <input type="url" placeholder={isAr ? 'رابط الملف على Drive / Nextcloud (اختياري)' : 'External cloud URL (optional)'} value={externalUrl} onChange={(e) => setExternalUrl(e.target.value)} className="md:col-span-3 min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm" />
            <textarea rows={3} placeholder={isAr ? 'أو الصق محتوى نصي / JSON خفيف لحفظه سحابياً...' : 'Or paste lightweight text/JSON content...'} value={contentText} onChange={(e) => setContentText(e.target.value)} className="md:col-span-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-sm font-mono-tabular" />
            {errorMsg && <p className="md:col-span-3 text-xs text-red-600">{errorMsg}</p>}
            <div className="md:col-span-3 flex justify-end">
              <button type="submit" className="min-h-[42px] px-5 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-amber-600 text-white">
                {isAr ? 'حفظ في الفهرس السحابي' : 'Save file entry'}
              </button>
            </div>
          </form>

          <div className="divide-y divide-slate-200 dark:divide-slate-800 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
            {filteredFiles.length === 0 ? (
              <p className="p-8 text-center text-xs text-slate-500">
                {isAr ? 'لا توجد ملفات مفهرسة بعد.' : 'No cloud file entries yet.'}
              </p>
            ) : (
              filteredFiles.map((f) => (
                <div key={f.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold">{f.fileName}</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                      {f.storageProvider} · {f.category} · v{f.version} · {(f.sizeBytes / 1024).toFixed(1)} KB
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {(f.contentText || f.externalUrl) && (
                      <button
                        type="button"
                        onClick={() => handleDownloadFile(f)}
                        className="min-h-[36px] px-3 inline-flex items-center gap-1 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700"
                      >
                        <Download className="w-3.5 h-3.5" />
                        {isAr ? 'تنزيل' : 'Download'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={async () => {
                        await deleteCloudFile(uid, f.id);
                        await onRefresh();
                      }}
                      className="p-2 text-slate-500 hover:text-red-600"
                      aria-label="Delete file"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
