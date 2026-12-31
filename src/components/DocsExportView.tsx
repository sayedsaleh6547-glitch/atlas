import { useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { getAuthToken } from '../firebase';
import {
  ARABIC_USER_GUIDE,
  INTEGRATION_INVENTORY,
  LICENSE_COMPLIANCE_CHECKLIST,
  RECOVERY_PROCEDURES,
  REQUIREMENT_MATRIX,
} from '../lib/docsData';
import { CENTRAL_OWNER_EMAIL } from '../lib/constants';
import type {
  AgentProfile,
  ApprovalRequest,
  AuditLog,
  CloudFile,
  CustomerRecord,
  InvoiceRecord,
  KnowledgeDoc,
  Language,
  LeadRecord,
  ScheduleJob,
  ServiceOutput,
  TaskRecord,
} from '../types';

interface DocsExportViewProps {
  language: Language;
  dataSnapshot: {
    tasks: TaskRecord[];
    agents: AgentProfile[];
    approvals: ApprovalRequest[];
    leads: LeadRecord[];
    customers: CustomerRecord[];
    invoices: InvoiceRecord[];
    knowledge: KnowledgeDoc[];
    files: CloudFile[];
    schedules: ScheduleJob[];
    auditLogs: AuditLog[];
    serviceOutputs: ServiceOutput[];
  };
}

export function DocsExportView({ language, dataSnapshot }: DocsExportViewProps) {
  const isAr = language === 'ar';
  const [downloadingSource, setDownloadingSource] = useState(false);
  const [exportMsg, setExportMsg] = useState('');

  const handleExportDatabaseJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      project: 'أطلس',
      centralOwnerEmail: CENTRAL_OWNER_EMAIL,
      collections: dataSnapshot,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `atlas-ai-db-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setExportMsg(
      isAr ? 'تم تنزيل نسخة قاعدة البيانات الاحتياطية (JSON).' : 'Database backup JSON downloaded.'
    );
  };

  const handleDownloadSourceBundle = async () => {
    setDownloadingSource(true);
    setExportMsg('');
    try {
      const token = await getAuthToken();
      const resp = await fetch('/api/export/source-bundle', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!resp.ok) {
        const data = await resp.json().catch(() => ({}));
        throw new Error(data.error || 'Export failed');
      }
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'atlas-ai-source-bundle.json';
      a.click();
      URL.revokeObjectURL(url);
      setExportMsg(
        isAr
          ? 'تم تنزيل حزمة الكود المصدري (بدون أي مفاتيح سرية).'
          : 'Source bundle downloaded (secrets excluded).'
      );
    } catch (err) {
      setExportMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setDownloadingSource(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="border-b border-slate-200 dark:border-slate-800 pb-5 space-y-2">
        <h1 className="text-2xl font-bold">
          {isAr ? 'التوثيق، النسخ الاحتياطي، والتصدير' : 'Documentation, Backup & Portability'}
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          {isAr
            ? 'لا يوجد احتكار تقني: يمكنك تنزيل بياناتك والكود المصدري بالكامل وحفظهما في Google Drive الخاص بالحساب المركزي.'
            : 'Zero vendor lock-in: export your full database and source code bundle safely without secrets.'}
        </p>
        <div className="flex flex-wrap gap-3 pt-2">
          <button
            type="button"
            onClick={handleExportDatabaseJson}
            className="min-h-[44px] px-5 inline-flex items-center gap-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-amber-600 text-white"
          >
            <Download className="w-4 h-4" />
            {isAr ? 'تصدير نسخة قاعدة البيانات (JSON)' : 'Export Database Backup (JSON)'}
          </button>
          <button
            type="button"
            disabled={downloadingSource}
            onClick={handleDownloadSourceBundle}
            className="min-h-[44px] px-5 inline-flex items-center gap-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
          >
            {downloadingSource ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Download className="w-4 h-4" />
            )}
            {isAr ? 'تحميل حزمة الكود المصدري' : 'Download Source Bundle'}
          </button>
        </div>
        {exportMsg && (
          <p className="text-xs text-emerald-700 dark:text-emerald-400 pt-1">{exportMsg}</p>
        )}
      </div>

      {/* Requirement Verification Matrix */}
      <section className="space-y-3">
        <h2 className="text-lg font-bold">
          {isAr ? 'مصفوفة التحقق من المتطلبات (بأمانة تقنية)' : 'Requirement Verification Matrix'}
        </h2>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
              <tr>
                <th className="text-start px-4 py-3">{isAr ? 'المجال' : 'Area'}</th>
                <th className="text-start px-4 py-3">{isAr ? 'المتطلب' : 'Requirement'}</th>
                <th className="text-start px-4 py-3">{isAr ? 'الحالة' : 'Status'}</th>
                <th className="text-start px-4 py-3">{isAr ? 'ملاحظات' : 'Notes'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {REQUIREMENT_MATRIX.map((row) => (
                <tr key={row.area}>
                  <td className="px-4 py-3 font-semibold whitespace-nowrap">{row.area}</td>
                  <td className="px-4 py-3">{isAr ? row.requirementAr : row.requirementEn}</td>
                  <td className="px-4 py-3 font-mono-tabular whitespace-nowrap text-slate-800 dark:text-slate-200">
                    {row.status}
                  </td>
                  <td className="px-4 py-3 text-slate-600 dark:text-slate-400">
                    {isAr ? row.notesAr : row.notesEn}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Arabic User Guide */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
        <h2 className="text-lg font-bold">
          {isAr ? 'دليل الاستخدام العربي السريع (من الهاتف)' : 'Arabic Quick-Start User Guide'}
        </h2>
        <ol className="space-y-2 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
          {ARABIC_USER_GUIDE.map((step, i) => (
            <li key={i}>{step}</li>
          ))}
        </ol>
      </section>

      {/* Integration Inventory */}
      <section className="space-y-3">
        <h2 className="text-lg font-bold">
          {isAr ? 'جرد التكاملات والبدائل المجانية' : 'Integration Inventory & Free Fallbacks'}
        </h2>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr>
                <th className="text-start px-4 py-3">{isAr ? 'الخدمة' : 'Service'}</th>
                <th className="text-start px-4 py-3">{isAr ? 'الملكية' : 'Owner'}</th>
                <th className="text-start px-4 py-3">{isAr ? 'الحد المجاني' : 'Free tier'}</th>
                <th className="text-start px-4 py-3">{isAr ? 'البديل المجاني' : 'Free fallback'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {INTEGRATION_INVENTORY.map((item) => (
                <tr key={item.name}>
                  <td className="px-4 py-3 font-semibold">{item.name}</td>
                  <td className="px-4 py-3">{item.owner}</td>
                  <td className="px-4 py-3">{item.cost}</td>
                  <td className="px-4 py-3 text-slate-600 dark:text-slate-400">{item.fallback}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Recovery & Continuity */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {RECOVERY_PROCEDURES.map((rec) => (
          <article
            key={rec.scenarioEn}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-2"
          >
            <h3 className="text-sm font-bold">{isAr ? rec.scenarioAr : rec.scenarioEn}</h3>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              {isAr ? rec.stepsAr : rec.stepsEn}
            </p>
          </article>
        ))}
      </section>

      {/* License Compliance */}
      <section className="space-y-3">
        <h2 className="text-lg font-bold">
          {isAr ? 'مراجعة التراخيص وحقوق الاستخدام التجاري' : 'License & Rights Compliance'}
        </h2>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr>
                <th className="text-start px-4 py-3">{isAr ? 'المكون' : 'Component'}</th>
                <th className="text-start px-4 py-3">{isAr ? 'الترخيص' : 'License'}</th>
                <th className="text-start px-4 py-3">{isAr ? 'الاستخدام التجاري' : 'Commercial use'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {LICENSE_COMPLIANCE_CHECKLIST.map((l) => (
                <tr key={l.item}>
                  <td className="px-4 py-3 font-semibold">{l.item}</td>
                  <td className="px-4 py-3 font-mono-tabular">{l.license}</td>
                  <td className="px-4 py-3 text-slate-600 dark:text-slate-400">{l.commercialUse}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
