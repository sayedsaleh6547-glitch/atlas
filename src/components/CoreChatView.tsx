import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Loader2,
  MessageSquare,
  Play,
  RotateCcw,
  Send,
  Trash2,
  Wrench,
  XCircle,
} from 'lucide-react';
import { getAuthToken } from '../firebase';
import {
  bumpAgentStats,
  bumpAiRequestCount,
  createApprovalRequest,
  createTask,
  deleteTaskRecord,
  logAudit,
  updateTaskRecord,
} from '../lib/dbService';
import type {
  AgentProfile,
  ApprovalActionType,
  EmailReportEntry,
  KnowledgeDoc,
  Language,
  PlanStep,
  RiskLevel,
  SearchAttempt,
  SearchSource,
  TaskRecord,
  ToolExecutionTrace,
} from '../types';

interface CoreChatViewProps {
  uid: string;
  language: Language;
  agents: AgentProfile[];
  tasks: TaskRecord[];
  knowledge: KnowledgeDoc[];
  onRefresh: () => Promise<void>;
  onNotify: (type: 'info' | 'success' | 'warning' | 'error', title: string, message: string) => void;
  onSendReport: (params: {
    actionName: string;
    doingNow: string;
    completed: string;
    remaining: string;
    details?: string;
    errorReason?: string;
  }) => Promise<EmailReportEntry>;
}

interface PlannerResponse {
  plan: {
    title: string;
    summary: string;
    primaryAgentCode: string;
    delegatedAgentCodes: string[];
    priority: TaskRecord['priority'];
    approvalRequired: boolean;
    approvalActionType: ApprovalActionType;
    approvalReason: string;
    riskLevel: RiskLevel;
    planSteps: Array<{
      stepNumber: number;
      title: string;
      agentCode: string;
      requiresApproval: boolean;
    }>;
  };
  modelUsed: string;
}

interface ChatMessage {
  role: 'user' | 'assistant';
  text: string;
  sources?: SearchSource[];
  providerUsed?: string;
  attempts?: SearchAttempt[];
  traces?: ToolExecutionTrace[];
  verified?: boolean;
  turnsUsed?: number;
  error?: boolean;
}

export function CoreChatView({
  uid,
  language,
  agents,
  tasks,
  knowledge,
  onRefresh,
  onNotify,
  onSendReport,
}: CoreChatViewProps) {
  const isAr = language === 'ar';

  // Direct live Gemini chat / autonomous agent executor state
  const [chatInput, setChatInput] = useState('');
  const [autonomousMode, setAutonomousMode] = useState(true);
  const [useSearch, setUseSearch] = useState(true);
  const [chatLoading, setChatLoading] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);

  // Task orchestrator state
  const [prompt, setPrompt] = useState('');
  const [planning, setPlanning] = useState(false);
  const [runningTaskId, setRunningTaskId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [noticeMsg, setNoticeMsg] = useState('');

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = chatInput.trim();
    if (!text) return;
    setChatInput('');
    const nextHistory = [...messages.filter((m) => !m.error), { role: 'user' as const, text }];
    setMessages((prev) => [...prev, { role: 'user', text }]);
    setChatLoading(true);

    try {
      const token = await getAuthToken();
      if (autonomousMode) {
        const resp = await fetch('/api/atlas/agent-run', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            prompt: text,
            language,
            agentCode: 'core',
            allowEmailSend: true,
            allowFirestoreWrite: true,
            maxTurns: 7,
          }),
        });
        const data = await resp.json();
        if (!resp.ok || (!data.ok && !data.reply)) {
          const realErr = data.error || 'فشل التنفيذ الذاتي للوكيل';
          setMessages((prev) => [
            ...prev,
            {
              role: 'assistant',
              text: realErr,
              traces: data.traces || [],
              verified: false,
              turnsUsed: data.turnsUsed,
              error: true,
            },
          ]);
          onNotify('error', isAr ? 'خطأ في التنفيذ الذاتي' : 'Autonomous Run Error', realErr);
          return;
        }
        setMessages((prev) => [
          ...prev,
          {
            role: 'assistant',
            text: data.reply || data.error || '',
            providerUsed: `autonomous_tools (${data.turnsUsed || 1} turns)`,
            traces: data.traces || [],
            verified: Boolean(data.verified),
            turnsUsed: data.turnsUsed,
          },
        ]);
        await bumpAiRequestCount(uid);
        await onRefresh();
        return;
      }

      const resp = await fetch('/api/atlas/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          prompt: text,
          language,
          useSearch,
          history: nextHistory.slice(-6).map((m) => ({ role: m.role, text: m.text })),
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        const realErr = data.error || 'فشل الاتصال بنموذج Gemini';
        setMessages((prev) => [
          ...prev,
          { role: 'assistant', text: realErr, attempts: data.attempts, error: true },
        ]);
        onNotify('error', isAr ? 'خطأ من أطلس (Gemini)' : 'Atlas Gemini Error', realErr);
        void onSendReport({
          actionName: 'خطأ في محادثة أطلس',
          doingNow: 'محاولة الحصول على رد حقيقي من Gemini.',
          completed: 'لا يوجد — فشل الاتصال.',
          remaining: 'التحقق من حالة الحصة أو المحاولة مرة أخرى.',
          errorReason: realErr,
        });
        return;
      }

      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: data.reply,
          sources: data.sources || [],
          providerUsed: data.providerUsed,
          attempts: data.attempts || [],
        },
      ]);
      await bumpAiRequestCount(uid);
    } catch (err) {
      const realErr = err instanceof Error ? err.message : String(err);
      setMessages((prev) => [...prev, { role: 'assistant', text: realErr, error: true }]);
      onNotify('error', isAr ? 'خطأ اتصال' : 'Connection error', realErr);
    } finally {
      setChatLoading(false);
    }
  };

  const handleCreatePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = prompt.trim();
    if (trimmed.length < 3) return;
    setErrorMsg('');
    setNoticeMsg('');
    setPlanning(true);

    try {
      const token = await getAuthToken();
      const recentMemory = knowledge
        .slice(0, 5)
        .map((k) => `${k.title}: ${k.content.slice(0, 220)}`);

      const resp = await fetch('/api/atlas/plan', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          prompt: trimmed,
          language,
          agents: agents.map((a) => ({
            code: a.code,
            nameAr: a.nameAr,
            nameEn: a.nameEn,
          })),
          recentMemory,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Planning failed');
      }

      const { plan } = data as PlannerResponse;
      const steps: PlanStep[] = (plan.planSteps || []).map((s, idx) => ({
        stepNumber: s.stepNumber || idx + 1,
        title: s.title,
        agentCode: s.agentCode || plan.primaryAgentCode,
        requiresApproval: Boolean(s.requiresApproval),
        status: s.requiresApproval ? 'awaiting_approval' : 'pending',
      }));

      const primaryAgent = agents.find((a) => a.code === plan.primaryAgentCode);
      const taskId = await createTask(uid, {
        title: plan.title || trimmed.slice(0, 80),
        prompt: trimmed,
        language,
        assignedAgentId: primaryAgent?.id || plan.primaryAgentCode,
        delegatedAgents: plan.delegatedAgentCodes || [],
        planSteps: steps,
        status: plan.approvalRequired ? 'awaiting_approval' : 'queued',
        priority: plan.priority || 'medium',
        approvalRequired: Boolean(plan.approvalRequired),
        checkpoint: plan.summary?.slice(0, 480) || 'Planned by Atlas',
        resultSummary: plan.summary || '',
      });

      if (plan.approvalRequired) {
        await createApprovalRequest(uid, {
          title: plan.title,
          actionType: plan.approvalActionType || 'external_message',
          riskLevel: plan.riskLevel || 'medium',
          requestedByAgentId: plan.primaryAgentCode || 'atlas',
          relatedTaskId: taskId,
          payloadSummary: `${plan.approvalReason}\n\n${plan.summary}`.slice(0, 3900),
        });
        onNotify(
          'warning',
          isAr ? 'طلب موافقة جديد' : 'Approval required',
          isAr
            ? `المهمة "${plan.title}" في انتظار قرارك في صفحة الموافقات.`
            : `Task "${plan.title}" awaits your decision in Approvals.`
        );
      } else {
        onNotify('success', isAr ? 'تم تجهيز الخطة' : 'Plan ready', plan.title);
      }

      void onSendReport({
        actionName: plan.approvalRequired ? `طلب موافقة: ${plan.title}` : `تخطيط مهمة: ${plan.title}`,
        doingNow: plan.approvalRequired
          ? 'انتظار قرار المالك (موافق / ارفض) داخل صفحة الموافقات.'
          : 'المهمة جاهزة للتنفيذ في طابور المهام.',
        completed: `تم تحليل الطلب وتوزيع ${steps.length} خطوات عبر أطلس.`,
        remaining: plan.approvalRequired
          ? 'استكمال التنفيذ تلقائياً بمجرد الضغط على "موافق".'
          : 'تنفيذ الخطوات المطلوبة.',
        details: plan.summary,
      });

      await bumpAiRequestCount(uid);
      setPrompt('');
      setNoticeMsg(
        plan.approvalRequired
          ? isAr
            ? 'تم إعداد الخطة وتحويلها لصفحة الموافقات بزرارين: موافق وارفض.'
            : 'Plan created and routed to Approvals.'
          : isAr
          ? 'تم إعداد الخطة وحفظها في طابور المهام.'
          : 'Plan created and persisted in the task queue.'
      );
      await onRefresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      onNotify('error', isAr ? 'فشل تجهيز الخطة' : 'Planning failed', msg);
      void onSendReport({
        actionName: 'خطأ في تخطيط مهمة',
        doingNow: 'محاولة تخطيط طلب جديد عبر Gemini.',
        completed: 'لا يوجد.',
        remaining: 'المراجعة أو إعادة المحاولة.',
        errorReason: msg,
      });
    } finally {
      setPlanning(false);
    }
  };

  const handleRunTaskSteps = async (task: TaskRecord) => {
    setErrorMsg('');
    setNoticeMsg('');
    setRunningTaskId(task.id);

    try {
      const token = await getAuthToken();
      await updateTaskRecord(task.id, { status: 'running', errorMessage: '' });

      const updatedSteps = [...task.planSteps];
      const collectedOutputs: string[] = [];

      for (let i = 0; i < updatedSteps.length; i++) {
        const step = updatedSteps[i];
        if (step.status === 'completed') {
          if (step.output) collectedOutputs.push(`### ${step.stepNumber}. ${step.title}\n${step.output}`);
          continue;
        }
        if (step.requiresApproval) {
          updatedSteps[i] = { ...step, status: 'awaiting_approval' };
          continue;
        }

        const matchedAgent = agents.find((a) => a.code === step.agentCode);
        const resp = await fetch('/api/atlas/execute-step', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            agentCode: matchedAgent?.code || step.agentCode || 'research_agent',
            agentName: matchedAgent
              ? isAr
                ? matchedAgent.nameAr
                : matchedAgent.nameEn
              : step.agentCode,
            agentSystemPrompt:
              matchedAgent?.systemPrompt ||
              'You are an Atlas specialist agent. Be concise, honest, and zero-cost focused.',
            taskTitle: task.title,
            stepTitle: step.title,
            originalPrompt: task.prompt,
            language: task.language,
          }),
        });
        const data = await resp.json();
        if (!resp.ok) {
          updatedSteps[i] = { ...step, status: 'failed' };
          if (matchedAgent) await bumpAgentStats(matchedAgent.id, false);
          throw new Error(data.error || `Step ${step.stepNumber} failed`);
        }

        const stepVerified = Boolean(data.verified);
        const traceSummary = Array.isArray(data.traces) && data.traces.length > 0
          ? `\n\n[Tool Evidence: ${(data.traces as ToolExecutionTrace[]).map((tr) => `${tr.tool}:${tr.verified ? 'OK' : 'FAIL'}${tr.httpStatus ? `(${tr.httpStatus})` : ''}`).join(', ')}]`
          : '';

        updatedSteps[i] = {
          ...step,
          status: stepVerified ? 'completed' : 'failed',
          output: (String(data.outputText || '') + traceSummary).slice(0, 4000),
        };
        collectedOutputs.push(
          `### ${step.stepNumber}. ${step.title} [${stepVerified ? 'VERIFIED' : 'UNVERIFIED'}]\n${data.outputText}${traceSummary}`
        );
        if (matchedAgent) await bumpAgentStats(matchedAgent.id, stepVerified);
        await bumpAiRequestCount(uid);
      }

      const hasPendingApproval = updatedSteps.some((s) => s.status === 'awaiting_approval');
      const hasFailedStep = updatedSteps.some((s) => s.status === 'failed');
      const finalStatus = hasFailedStep
        ? 'failed'
        : hasPendingApproval
        ? 'awaiting_approval'
        : 'completed';

      await updateTaskRecord(task.id, {
        status: finalStatus,
        planSteps: updatedSteps,
        checkpoint: hasPendingApproval
          ? isAr
            ? 'بانتظار موافقة المالك على الخطوة الحساسة'
            : 'Paused awaiting owner approval'
          : isAr
          ? 'اكتملت جميع الخطوات المصرح بها'
          : 'All authorized steps completed',
        resultSummary: collectedOutputs.join('\n\n').slice(0, 19500) || task.resultSummary,
      });

      await logAudit(
        uid,
        'agent',
        'atlas',
        'task_executed',
        'info',
        `Executed task "${task.title}" -> ${finalStatus}`,
        `tasks/${task.id}`
      );
      onNotify(
        'success',
        isAr ? 'اكتمل تنفيذ المهمة' : 'Task executed',
        `${task.title} (${finalStatus})`
      );
      void onSendReport({
        actionName: `تنفيذ مهمة: ${task.title}`,
        doingNow: finalStatus === 'awaiting_approval' ? 'متوقفة بانتظار موافقة المالك.' : 'تم الإنجاز.',
        completed: `اكتمل تنفيذ المهمة "${task.title}" بحالة ${finalStatus}.`,
        remaining: finalStatus === 'awaiting_approval' ? 'قرار المالك على الخطوة الحساسة.' : 'لا يوجد.',
      });
      setNoticeMsg(
        isAr ? 'تم تنفيذ الخطوات المصرح بها وحفظ المخرجات.' : 'Authorized steps executed and saved.'
      );
      await onRefresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await updateTaskRecord(task.id, {
        status: 'failed',
        errorMessage: msg,
        retryCount: (task.retryCount || 0) + 1,
      });
      setErrorMsg(msg);
      onNotify('error', isAr ? 'فشل تنفيذ المهمة' : 'Execution failed', msg);
      void onSendReport({
        actionName: `فشل مهمة: ${task.title}`,
        doingNow: 'توقف التنفيذ بسبب خطأ حقيقي.',
        completed: 'تم حفظ حالة المهمة للمحاولة لاحقاً.',
        remaining: 'مراجعة الخطأ وإعادة المحاولة.',
        errorReason: msg,
      });
      await onRefresh();
    } finally {
      setRunningTaskId(null);
    }
  };

  const handleDeleteTask = async (taskId: string) => {
    await deleteTaskRecord(uid, taskId);
    await onRefresh();
  };

  return (
    <div className="space-y-8">
      {/* Direct Live Gemini Chat with Grounded Search */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 md:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h1 className="text-xl font-bold flex items-center gap-2">
              <MessageSquare className="w-5 h-5 text-amber-700 dark:text-amber-400" />
              {isAr ? 'محادثة أطلس الحقيقية (Gemini)' : 'Live Atlas Chat (Gemini)'}
            </h1>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
              {isAr
                ? 'ردود حقيقية مباشرة من Gemini فقط — لا توجد ردود محلية جاهزة، وأي خطأ يظهر بوضوح.'
                : 'Live Gemini responses only — zero mock/canned replies, real errors surfaced verbatim.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-amber-800 dark:text-amber-300">
              <input
                type="checkbox"
                checked={autonomousMode}
                onChange={(e) => setAutonomousMode(e.target.checked)}
              />
              {isAr ? 'وضع التنفيذ الحقيقي بالأدوات (الـ 20 وكيلاً)' : 'Autonomous Tool Mode (20 agents)'}
            </label>
            {!autonomousMode && (
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={useSearch}
                  onChange={(e) => setUseSearch(e.target.checked)}
                />
                {isAr ? 'بحث موثق' : 'Grounded search'}
              </label>
            )}
          </div>
        </div>

        {messages.length > 0 && (
          <div className="space-y-3 max-h-96 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg p-3 bg-slate-50 dark:bg-slate-950">
            {messages.map((m, idx) => (
              <div
                key={idx}
                className={`p-3 rounded-lg text-sm leading-relaxed space-y-2 ${
                  m.role === 'user'
                    ? 'bg-slate-900 text-white dark:bg-amber-600 ms-6'
                    : m.error
                    ? 'bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-red-800 dark:text-red-300 me-6'
                    : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 me-6'
                }`}
              >
                <div className="whitespace-pre-wrap">{m.text}</div>
                {m.providerUsed && !m.error && (
                  <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono-tabular opacity-85">
                    <span>
                      {isAr ? 'المسار:' : 'Mode:'} {m.providerUsed}
                    </span>
                    {typeof m.verified === 'boolean' && (
                      <span
                        className={`inline-flex items-center gap-1 font-semibold ${
                          m.verified ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {m.verified ? <CheckCircle2 className="w-3 h-3" /> : <AlertTriangle className="w-3 h-3" />}
                        {m.verified ? (isAr ? 'موثق بأدلة' : 'Verified') : isAr ? 'غير موثق بالكامل' : 'Unverified'}
                      </span>
                    )}
                  </div>
                )}
                {m.traces && m.traces.length > 0 && (
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
                    <div className="text-[11px] font-bold flex items-center gap-1 text-slate-600 dark:text-slate-400">
                      <Wrench className="w-3 h-3" />
                      {isAr ? `سجل الأدوات المنفذة (${m.traces.length})` : `Executed tool trace (${m.traces.length})`}
                    </div>
                    {m.traces.map((tr) => (
                      <div
                        key={tr.id}
                        className="text-[11px] font-mono-tabular rounded-md p-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-0.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold inline-flex items-center gap-1">
                            {tr.verified && tr.ok ? (
                              <CheckCircle2 className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                            ) : (
                              <XCircle className="w-3 h-3 text-red-600 dark:text-red-400 shrink-0" />
                            )}
                            {tr.tool} ({tr.agentCode})
                            {tr.httpStatus ? ` · HTTP ${tr.httpStatus}` : ''}
                          </span>
                          <span className="text-slate-500">{tr.durationMs}ms</span>
                        </div>
                        <div className="text-slate-600 dark:text-slate-400 break-words">{tr.summary}</div>
                        {tr.evidence && (
                          <div className="text-emerald-700 dark:text-emerald-400 break-all">{tr.evidence}</div>
                        )}
                        {tr.error && <div className="text-red-600 dark:text-red-400 break-words">{tr.error}</div>}
                      </div>
                    ))}
                  </div>
                )}
                {m.attempts && m.attempts.length > 0 && (
                  <div className="text-[11px] font-mono-tabular space-y-0.5 opacity-80">
                    {m.attempts.map((a, i) => (
                      <div key={i}>
                        {a.provider}: {a.ok ? `OK (${a.sourceCount})` : `FAILED (${a.error})`}
                      </div>
                    ))}
                  </div>
                )}
                {m.sources && m.sources.length > 0 && (
                  <div className="pt-1.5 border-t border-slate-200 dark:border-slate-800 space-y-1">
                    {m.sources.map((src, i) => (
                      <a
                        key={i}
                        href={src.url}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="flex items-center gap-1 text-xs text-amber-700 dark:text-amber-400 hover:underline truncate"
                      >
                        <ExternalLink className="w-3 h-3 shrink-0" />
                        <span className="truncate">{src.title}</span>
                      </a>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        <form onSubmit={handleSendChat} className="flex gap-2">
          <input
            type="text"
            value={chatInput}
            onChange={(e) => setChatInput(e.target.value)}
            placeholder={
              isAr ? 'اسأل أطلس أي سؤال مباشر أو معلومة حديثة...' : 'Ask Atlas directly...'
            }
            className="flex-1 min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 text-sm"
          />
          <button
            type="submit"
            disabled={chatLoading || !chatInput.trim()}
            className="min-h-[44px] px-5 inline-flex items-center gap-1.5 text-sm font-semibold rounded-lg bg-slate-900 dark:bg-amber-600 text-white disabled:opacity-50 whitespace-nowrap"
          >
            {chatLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            {isAr ? 'إرسال' : 'Send'}
          </button>
        </form>
      </section>

      {/* Command Orchestrator */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 md:p-6 space-y-4">
        <div className="space-y-1">
          <h2 className="text-lg font-bold">
            {isAr ? 'تخطيط المهام وتوزيعها على الوكلاء الـ 20' : 'Task Planner & Agent Orchestrator'}
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            {isAr
              ? 'أي خطوة حساسة تُحوَّل تلقائياً لصفحة الموافقات بزرارين: موافق وارفض، وعند الموافقة يستمر التنفيذ تلقائياً.'
              : 'Sensitive steps automatically route to Approvals and auto-resume upon your approval.'}
          </p>
        </div>

        <form onSubmit={handleCreatePlan} className="space-y-3">
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            rows={3}
            maxLength={4000}
            placeholder={
              isAr
                ? 'مثال: جهزلي خطة تسويق مجانية ومراسلات مسودة لمحل عطارة في الإسكندرية...'
                : 'Example: Prepare a free marketing plan and draft outreach...'
            }
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3.5 text-sm leading-relaxed"
          />
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={planning || prompt.trim().length < 3}
              className="min-h-[44px] px-5 inline-flex items-center gap-2 text-sm font-semibold rounded-lg bg-slate-900 dark:bg-amber-600 text-white disabled:opacity-50"
            >
              {planning ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              {planning
                ? isAr
                  ? 'جاري تجهيز الخطة...'
                  : 'Planning...'
                : isAr
                ? 'تحليل وتجهيز الخطة'
                : 'Plan & Save Task'}
            </button>
          </div>
        </form>

        {errorMsg && (
          <div className="text-sm text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg p-3">
            {errorMsg}
          </div>
        )}
        {noticeMsg && (
          <div className="text-sm text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 rounded-lg p-3">
            {noticeMsg}
          </div>
        )}
      </section>

      {/* Persistent Task Queue */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">
            {isAr ? 'طابور المهام وسجل التنفيذ' : 'Persistent Task Queue'}
          </h2>
          <span className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
            {tasks.length} {isAr ? 'مهمة' : 'tasks'}
          </span>
        </div>

        {tasks.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            {isAr
              ? 'الطابور فارغ حالياً.'
              : 'The task queue is empty.'}
          </div>
        ) : (
          <div className="space-y-4">
            {tasks.map((task) => {
              const isBusy = runningTaskId === task.id;
              const canRun =
                task.status === 'queued' ||
                task.status === 'failed' ||
                task.planSteps.some((s) => s.status === 'pending');

              return (
                <article
                  key={task.id}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
                    <div className="space-y-1 min-w-0">
                      <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                        {task.title}
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {task.status}
                        <span aria-hidden="true"> · </span>
                        {task.priority}
                        <span aria-hidden="true"> · </span>
                        <span className="font-mono-tabular">
                          {isAr ? `محاولات: ${task.retryCount}/${task.maxRetries}` : `Retries: ${task.retryCount}/${task.maxRetries}`}
                        </span>
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {canRun && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleRunTaskSteps(task)}
                          className="min-h-[40px] px-3.5 inline-flex items-center gap-1.5 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-amber-600 text-white disabled:opacity-50 whitespace-nowrap"
                        >
                          {isBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : task.status === 'failed' ? (
                            <RotateCcw className="w-3.5 h-3.5" />
                          ) : (
                            <Play className="w-3.5 h-3.5" />
                          )}
                          {isAr ? (isBusy ? 'ينفذ...' : 'تنفيذ الخطوات') : isBusy ? 'Running...' : 'Execute'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDeleteTask(task.id)}
                        aria-label="Delete task"
                        className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-red-600"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {task.planSteps.length > 0 && (
                    <ol className="space-y-1.5">
                      {task.planSteps.map((step) => (
                        <li
                          key={step.stepNumber}
                          className="text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-1 py-1.5 border-b border-slate-100 dark:border-slate-800/70 last:border-b-0"
                        >
                          <span>
                            <span className="font-mono-tabular text-slate-400 me-2">
                              {step.stepNumber}.
                            </span>
                            {step.title}
                          </span>
                          <span className="text-slate-500 font-mono-tabular shrink-0">
                            {step.agentCode} · {step.status}
                          </span>
                        </li>
                      ))}
                    </ol>
                  )}

                  {task.errorMessage && (
                    <p className="text-xs text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/30 rounded-lg p-3">
                      {task.errorMessage}
                    </p>
                  )}

                  {task.resultSummary && (
                    <pre className="text-xs leading-relaxed whitespace-pre-wrap font-sans bg-slate-50 dark:bg-slate-950 rounded-lg p-4 border border-slate-200 dark:border-slate-800 max-h-96 overflow-y-auto">
                      {task.resultSummary}
                    </pre>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
