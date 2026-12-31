import { useState } from 'react';
import { Check, Loader2, Plus, X } from 'lucide-react';
import { createApprovalRequest } from '../lib/dbService';
import type { ApprovalActionType, ApprovalRequest, Language, RiskLevel } from '../types';

interface ApprovalsViewProps {
  uid: string;
  language: Language;
  approvals: ApprovalRequest[];
  onRefresh: () => Promise<void>;
  onDecisionWithAutoContinue: (
    apr: ApprovalRequest,
    decision: 'approved' | 'rejected',
    note: string
  ) => Promise<void>;
  onNotify: (type: 'info' | 'success' | 'warning' | 'error', title: string, message: string) => void;
  onSendReport: (params: {
    actionName: string;
    doingNow: string;
    completed: string;
    remaining: string;
    details?: string;
  }) => Promise<unknown>;
}

const ACTION_LABELS: Record<ApprovalActionType, { ar: string; en: string }> = {
  publish: { ar: 'نشر محتوى', en: 'Publishing' },
  delete: { ar: 'حذف بيانات أو ملفات', en: 'Delete data/files' },
  pricing: { ar: 'تغيير أسعار', en: 'Pricing change' },
  external_message: { ar: 'رسالة خارجية', en: 'External message' },
  customer_contact: { ar: 'التواصل مع عميل', en: 'Customer contact' },
  financial: { ar: 'التزام مالي', en: 'Financial commitment' },
  purchase: { ar: 'شراء أو اشتراك مدفوع', en: 'Purchase / paid plan' },
  ownership: { ar: 'تغيير ملكية حساب', en: 'Account ownership' },
  security: { ar: 'تعديل إعدادات أمان', en: 'Security change' },
  irreversible: { ar: 'إجراء غير قابل للتراجع', en: 'Irreversible action' },
};

export function ApprovalsView({
  uid,
  language,
  approvals,
  onRefresh,
  onDecisionWithAutoContinue,
  onNotify,
  onSendReport,
}: ApprovalsViewProps) {
  const isAr = language === 'ar';
  const [filter, setFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('pending');
  const [notesById, setNotesById] = useState<Record<string, string>>({});
  const [showNew, setShowNew] = useState(false);

  const [title, setTitle] = useState('');
  const [actionType, setActionType] = useState<ApprovalActionType>('external_message');
  const [riskLevel, setRiskLevel] = useState<RiskLevel>('medium');
  const [summary, setSummary] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const visible = approvals.filter((a) => filter === 'all' || a.decision === filter);

  const handleDecide = async (apr: ApprovalRequest, decision: 'approved' | 'rejected') => {
    setBusyId(apr.id);
    try {
      await onDecisionWithAutoContinue(apr, decision, notesById[apr.id] || '');
    } finally {
      setBusyId(null);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !summary.trim()) return;
    await createApprovalRequest(uid, {
      title: title.trim(),
      actionType,
      riskLevel,
      requestedByAgentId: 'owner_manual',
      relatedTaskId: '',
      payloadSummary: summary.trim(),
    });
    onNotify(
      'warning',
      isAr ? 'طلب موافقة جديد' : 'New approval request',
      title.trim()
    );
    void onSendReport({
      actionName: `طلب موافقة جديد: ${title.trim()}`,
      doingNow: 'انتظار قرار المالك (موافق / ارفض) داخل صفحة الموافقات.',
      completed: `تم تسجيل طلب الموافقة "${title.trim()}" بنجاح.`,
      remaining: 'تنفيذ أو إلغاء الإجراء فور صدور قرار المالك.',
      details: summary.trim(),
    });
    setTitle('');
    setSummary('');
    setShowNew(false);
    await onRefresh();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold">
            {isAr ? 'صفحة الموافقات' : 'Approvals'}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {isAr
              ? 'أي طلب يحتاج موافقتك يظهر هنا بزرارين كبار: موافق وارفض. عند الضغط على "موافق"، يكمل أطلس التنفيذ تلقائياً ويصلك تنبيه داخل التطبيق.'
              : 'Any action requiring permission appears here with large Approve and Reject buttons. Approving automatically resumes execution with an in-app alert.'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowNew((v) => !v)}
          className="min-h-[44px] px-4 inline-flex items-center gap-1.5 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-amber-600 text-white whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          {isAr ? 'إضافة طلب للموافقة' : 'Add request'}
        </button>
      </div>

      {showNew && (
        <form
          onSubmit={handleCreate}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 grid grid-cols-1 md:grid-cols-2 gap-4"
        >
          <input
            type="text"
            required
            placeholder={isAr ? 'عنوان الإجراء المطلوب مراجعته' : 'Action title'}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="md:col-span-2 min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm"
          />
          <select
            value={actionType}
            onChange={(e) => setActionType(e.target.value as ApprovalActionType)}
            className="min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm"
          >
            {Object.entries(ACTION_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {isAr ? v.ar : v.en}
              </option>
            ))}
          </select>
          <select
            value={riskLevel}
            onChange={(e) => setRiskLevel(e.target.value as RiskLevel)}
            className="min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm"
          >
            <option value="low">{isAr ? 'مخاطر منخفضة' : 'Low risk'}</option>
            <option value="medium">{isAr ? 'مخاطر متوسطة' : 'Medium risk'}</option>
            <option value="high">{isAr ? 'مخاطر عالية' : 'High risk'}</option>
            <option value="critical">{isAr ? 'حرج' : 'Critical'}</option>
          </select>
          <textarea
            required
            rows={3}
            placeholder={isAr ? 'تفاصيل الإجراء والأثر المتوقع...' : 'Details and expected impact...'}
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            className="md:col-span-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-sm"
          />
          <div className="md:col-span-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowNew(false)}
              className="min-h-[42px] px-4 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700"
            >
              {isAr ? 'إلغاء' : 'Cancel'}
            </button>
            <button
              type="submit"
              className="min-h-[42px] px-5 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-amber-600 text-white"
            >
              {isAr ? 'حفظ الطلب' : 'Save request'}
            </button>
          </div>
        </form>
      )}

      <div className="flex flex-wrap gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg w-fit">
        {(['pending', 'approved', 'rejected', 'all'] as const).map((st) => (
          <button
            key={st}
            type="button"
            onClick={() => setFilter(st)}
            className={`px-3.5 py-1.5 min-h-[38px] text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              filter === st
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {st === 'pending'
              ? isAr
                ? 'بانتظار قرارك'
                : 'Pending'
              : st === 'approved'
              ? isAr
                ? 'موافق عليها'
                : 'Approved'
              : st === 'rejected'
              ? isAr
                ? 'مرفوضة'
                : 'Rejected'
              : isAr
              ? 'الكل'
              : 'All'}
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center text-sm text-slate-500 dark:text-slate-400">
          {isAr
            ? 'لا توجد طلبات موافقة في هذه القائمة حالياً.'
            : 'No approval requests in this list.'}
        </div>
      ) : (
        <div className="space-y-4">
          {visible.map((apr) => {
            const isBusy = busyId === apr.id;
            return (
              <article
                key={apr.id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                  <div>
                    <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                      {apr.title}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {isAr ? ACTION_LABELS[apr.actionType]?.ar : ACTION_LABELS[apr.actionType]?.en}
                      <span aria-hidden="true"> · </span>
                      <span className="font-semibold text-amber-700 dark:text-amber-400">
                        {apr.riskLevel}
                      </span>
                      <span aria-hidden="true"> · </span>
                      <span className="font-mono-tabular">{apr.requestedByAgentId || 'atlas'}</span>
                    </p>
                  </div>
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-300 shrink-0">
                    {apr.decision === 'pending'
                      ? isAr
                        ? 'بانتظار قرارك'
                        : 'Pending'
                      : apr.decision === 'approved'
                      ? isAr
                        ? 'تمت الموافقة (مقفل)'
                        : 'Approved (locked)'
                      : isAr
                      ? 'مرفوض (مقفل)'
                      : 'Rejected (locked)'}
                  </span>
                </div>

                <p className="text-sm text-slate-700 dark:text-slate-300 whitespace-pre-wrap leading-relaxed bg-slate-50 dark:bg-slate-950 rounded-lg p-3.5 border border-slate-200 dark:border-slate-800">
                  {apr.payloadSummary}
                </p>

                {apr.decision === 'pending' ? (
                  <div className="space-y-3 pt-1">
                    <input
                      type="text"
                      placeholder={isAr ? 'ملاحظة اختيارية قبل القرار...' : 'Optional note...'}
                      value={notesById[apr.id] || ''}
                      onChange={(e) =>
                        setNotesById((prev) => ({ ...prev, [apr.id]: e.target.value }))
                      }
                      className="w-full min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 text-sm"
                    />
                    <div className="grid grid-cols-2 gap-3">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleDecide(apr, 'approved')}
                        className="min-h-[54px] px-4 inline-flex items-center justify-center gap-2 text-base font-bold rounded-xl bg-emerald-700 text-white hover:bg-emerald-800 disabled:opacity-50 transition-colors"
                      >
                        {isBusy ? (
                          <Loader2 className="w-5 h-5 animate-spin" />
                        ) : (
                          <Check className="w-5 h-5" />
                        )}
                        {isAr ? 'موافق' : 'Approve'}
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleDecide(apr, 'rejected')}
                        className="min-h-[54px] px-4 inline-flex items-center justify-center gap-2 text-base font-bold rounded-xl bg-red-600 text-white hover:bg-red-700 disabled:opacity-50 transition-colors"
                      >
                        <X className="w-5 h-5" />
                        {isAr ? 'ارفض' : 'Reject'}
                      </button>
                    </div>
                  </div>
                ) : (
                  apr.decisionNote && (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {isAr ? 'ملاحظة المالك:' : 'Owner note:'} {apr.decisionNote}
                    </p>
                  )
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
