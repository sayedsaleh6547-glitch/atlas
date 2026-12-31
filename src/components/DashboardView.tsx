import { ArrowLeft, ArrowRight, Bot, CheckSquare, Send, Users } from 'lucide-react';
import type {
  AgentProfile,
  ApprovalRequest,
  Language,
  LeadRecord,
  NavTab,
  ServerHealth,
  TaskRecord,
} from '../types';
import { t } from '../lib/i18n';
import { CENTRAL_OWNER_EMAIL } from '../lib/constants';

interface DashboardViewProps {
  language: Language;
  tasks: TaskRecord[];
  agents: AgentProfile[];
  approvals: ApprovalRequest[];
  leads: LeadRecord[];
  health: ServerHealth | null;
  onNavigate: (tab: NavTab) => void;
  onSeedAgents: () => Promise<void>;
  seeding: boolean;
}

export function DashboardView({
  language,
  tasks,
  agents,
  approvals,
  leads,
  health,
  onNavigate,
  onSeedAgents,
  seeding,
}: DashboardViewProps) {
  const copy = t(language);
  const isAr = language === 'ar';
  const ArrowIcon = isAr ? ArrowLeft : ArrowRight;

  const pendingApprovals = approvals.filter((a) => a.decision === 'pending');
  const readyAgents = agents.filter((a) => a.status === 'ready');
  const completedTasks = tasks.filter((x) => x.status === 'completed').length;

  const statusLabel = (s: TaskRecord['status']) => {
    const map: Record<TaskRecord['status'], string> = {
      queued: isAr ? 'في الانتظار' : 'Queued',
      running: isAr ? 'قيد التنفيذ' : 'Running',
      awaiting_approval: isAr ? 'بانتظار الموافقة' : 'Awaiting approval',
      completed: isAr ? 'مكتمل' : 'Completed',
      failed: isAr ? 'فشل' : 'Failed',
      cancelled: isAr ? 'ملغي' : 'Cancelled',
    };
    return map[s];
  };

  const kpis = [
    {
      label: copy.dashboard.pendingApprovals,
      value: pendingApprovals.length,
      accent: pendingApprovals.length > 0 ? 'text-amber-700 dark:text-amber-400' : 'text-slate-900 dark:text-slate-100',
      action: () => onNavigate('approvals'),
      icon: CheckSquare,
    },
    {
      label: copy.dashboard.activeTasks,
      value: tasks.length,
      meta: isAr ? `${completedTasks} مكتمل` : `${completedTasks} done`,
      accent: 'text-slate-900 dark:text-slate-100',
      action: () => onNavigate('core'),
      icon: Send,
    },
    {
      label: copy.dashboard.readyAgents,
      value: readyAgents.length,
      meta: isAr ? `من ${agents.length}` : `of ${agents.length}`,
      accent: 'text-slate-900 dark:text-slate-100',
      action: () => onNavigate('agents'),
      icon: Bot,
    },
    {
      label: copy.dashboard.crmLeads,
      value: leads.length,
      accent: 'text-slate-900 dark:text-slate-100',
      action: () => onNavigate('crm'),
      icon: Users,
    },
  ];

  return (
    <div className="space-y-8">
      {/* Header Summary */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-6">
        <div className="space-y-1.5 max-w-2xl">
          <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            {copy.dashboard.heading}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            {copy.dashboard.sub}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 pt-1">
            {isAr ? 'حساب الملكية المعتمد' : 'Central owner'}: <span className="font-mono-tabular">{CENTRAL_OWNER_EMAIL}</span>
            <span aria-hidden="true"> · </span>
            {health?.zeroCostMode !== false
              ? isAr
                ? 'وضع التكلفة الصفرية نشط'
                : 'Zero-cost mode active'
              : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {agents.length < 20 && (
            <button
              type="button"
              disabled={seeding}
              onClick={onSeedAgents}
              className="min-h-[44px] px-4 text-xs font-semibold rounded-lg border border-amber-600/40 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/70 transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              {seeding
                ? isAr
                  ? 'جاري التهيئة...'
                  : 'Initializing...'
                : isAr
                ? 'تفعيل الوكلاء الـ 20'
                : 'Activate 20 Agents'}
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate('core')}
            className="min-h-[44px] px-5 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-amber-600 text-white hover:opacity-90 transition-opacity whitespace-nowrap"
          >
            {copy.dashboard.newTaskCta}
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {kpis.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.label}
              type="button"
              onClick={item.action}
              className="text-start bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 hover:border-slate-400 dark:hover:border-slate-600 transition-colors min-h-[112px] flex flex-col justify-between"
            >
              <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
                <span className="truncate">{item.label}</span>
                <Icon className="w-4 h-4 shrink-0" />
              </div>
              <div className="flex items-baseline gap-2">
                <span className={`text-3xl font-bold font-mono-tabular ${item.accent}`}>
                  {item.value}
                </span>
                {item.meta && (
                  <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {item.meta}
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </div>

      {/* Two-Column Recent Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
            <h2 className="text-base font-bold">{copy.dashboard.recentTasks}</h2>
            <button
              type="button"
              onClick={() => onNavigate('core')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 dark:text-amber-400 hover:underline whitespace-nowrap"
            >
              {isAr ? 'عرض الكل' : 'View all'}
              <ArrowIcon className="w-3.5 h-3.5" />
            </button>
          </div>
          {tasks.length === 0 ? (
            <div className="py-8 text-center space-y-3">
              <p className="text-sm text-slate-500 dark:text-slate-400">
                {isAr
                  ? 'لا توجد مهام بعد. ابدأ بإرسال طلب باللهجة المصرية أو الإنجليزية لأطلس الأساسي.'
                  : 'No tasks yet. Submit your first instruction in Arabic or English to ATLAS Core.'}
              </p>
              <button
                type="button"
                onClick={() => onNavigate('core')}
                className="min-h-[42px] px-4 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                {copy.dashboard.newTaskCta}
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {tasks.slice(0, 6).map((task) => (
                <div key={task.id} className="py-3 space-y-1">
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 line-clamp-1">
                      {task.title}
                    </h3>
                    <span className="text-xs text-slate-500 dark:text-slate-400 shrink-0 whitespace-nowrap">
                      {statusLabel(task.status)}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-1">
                    {task.checkpoint}
                    <span aria-hidden="true"> · </span>
                    <span className="font-mono-tabular">{task.planSteps.length}</span>{' '}
                    {isAr ? 'خطوات' : 'steps'}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
            <h2 className="text-base font-bold">{copy.dashboard.urgentApprovals}</h2>
            <button
              type="button"
              onClick={() => onNavigate('approvals')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 dark:text-amber-400 hover:underline whitespace-nowrap"
            >
              {isAr ? 'مركز الموافقات' : 'Approval center'}
              <ArrowIcon className="w-3.5 h-3.5" />
            </button>
          </div>
          {pendingApprovals.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
              {isAr
                ? 'لا توجد طلبات موافقة معلقة حالياً. أي إجراء حساس سيصل هنا قبل التنفيذ.'
                : 'No pending approvals. Any sensitive, financial, or external action will pause here.'}
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {pendingApprovals.slice(0, 5).map((apr) => (
                <div key={apr.id} className="py-3 space-y-1">
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 line-clamp-1">
                      {apr.title}
                    </h3>
                    <span className="text-xs font-semibold text-amber-700 dark:text-amber-400 shrink-0 whitespace-nowrap">
                      {apr.riskLevel}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                    {apr.payloadSummary}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Zero-Cost Environment Notice */}
      <section className="border-t border-slate-200 dark:border-slate-800 pt-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-400">
        <span>{copy.dashboard.quotaNotice}</span>
        <span className="font-mono-tabular shrink-0">
          {health
            ? `Model: ${health.model} · Gemini: ${health.geminiConfigured ? 'ON' : 'OFF'} · Resend: ${health.emailConfigured ? 'ON' : 'Missing key'} · Tavily: ${health.tavilyConfigured ? 'ON' : 'Optional'}`
            : 'Checking server health...'}
        </span>
      </section>
    </div>
  );
}
