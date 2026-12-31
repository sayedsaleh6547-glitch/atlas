import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { CheckCircle2, AlertTriangle, Info, Loader2, ShieldCheck, X, XCircle } from 'lucide-react';
import { auth, getAuthToken, signInWithGoogle, signOutUser, testConnection } from './firebase';
import {
  bumpAgentStats,
  bumpAiRequestCount,
  decideApproval,
  ensureUserProfile,
  fetchAgents,
  fetchApprovals,
  fetchAuditLogs,
  fetchCustomers,
  fetchFiles,
  fetchInvoices,
  fetchKnowledge,
  fetchLeads,
  fetchSchedules,
  fetchServiceOutputs,
  fetchTasks,
  seedTwentyAgents,
  updateTaskRecord,
  updateUserPrefs,
} from './lib/dbService';
import { APP_BRAND_IMAGE, CENTRAL_OWNER_EMAIL } from './lib/constants';
import { t } from './lib/i18n';
import type {
  AgentProfile,
  AppNotification,
  ApprovalRequest,
  AuditLog,
  CloudFile,
  CustomerRecord,
  EmailReportEntry,
  InvoiceRecord,
  KnowledgeDoc,
  Language,
  LeadRecord,
  NavTab,
  ScheduleJob,
  ServerHealth,
  ServiceOutput,
  TaskRecord,
  ThemeMode,
  UserProfile,
} from './types';
import { ShellLayout } from './components/ShellLayout';
import { DashboardView } from './components/DashboardView';
import { CoreChatView } from './components/CoreChatView';
import { ComputerView } from './components/ComputerView';
import { VirtualAvatarsView } from './components/VirtualAvatarsView';
import { DigitalHandsView } from './components/DigitalHandsView';
import { AgentsView } from './components/AgentsView';
import { ApprovalsView } from './components/ApprovalsView';
import { CrmView } from './components/CrmView';
import { ServicesView } from './components/ServicesView';
import { KnowledgeFilesView } from './components/KnowledgeFilesView';
import { MonitoringView } from './components/MonitoringView';
import { DocsExportView } from './components/DocsExportView';

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authError, setAuthError] = useState('');
  const [signingIn, setSigningIn] = useState(false);

  const [language, setLanguage] = useState<Language>('ar');
  const [theme, setTheme] = useState<ThemeMode>('light');
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [health, setHealth] = useState<ServerHealth | null>(null);
  const [seedingAgents, setSeedingAgents] = useState(false);

  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [agents, setAgents] = useState<AgentProfile[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
  const [leads, setLeads] = useState<LeadRecord[]>([]);
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [knowledge, setKnowledge] = useState<KnowledgeDoc[]>([]);
  const [files, setFiles] = useState<CloudFile[]>([]);
  const [schedules, setSchedules] = useState<ScheduleJob[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [serviceOutputs, setServiceOutputs] = useState<ServiceOutput[]>([]);
  const [loadingData, setLoadingData] = useState(false);
  const [emailReports, setEmailReports] = useState<EmailReportEntry[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);

  // Sync RTL/LTR direction and Tailwind dark class
  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr';
  }, [language]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);

  // Startup Firestore connectivity probe
  useEffect(() => {
    testConnection().catch(() => undefined);
  }, []);

  const refreshHealth = useCallback(async () => {
    try {
      const resp = await fetch('/api/health');
      if (resp.ok) {
        setHealth((await resp.json()) as ServerHealth);
      }
    } catch {
      // Keep previous health state if transient network error occurs
    }
  }, []);

  useEffect(() => {
    refreshHealth();
  }, [refreshHealth]);

  const loadWorkspaceData = useCallback(async (uid: string) => {
    setLoadingData(true);
    try {
      const [
        ag,
        tk,
        ap,
        ld,
        cu,
        inv,
        kb,
        fl,
        sc,
        au,
        sv,
      ] = await Promise.all([
        fetchAgents(uid),
        fetchTasks(uid),
        fetchApprovals(uid),
        fetchLeads(uid),
        fetchCustomers(uid),
        fetchInvoices(uid),
        fetchKnowledge(uid),
        fetchFiles(uid),
        fetchSchedules(uid),
        fetchAuditLogs(uid),
        fetchServiceOutputs(uid),
      ]);
      setAgents(ag);
      setTasks(tk);
      setApprovals(ap);
      setLeads(ld);
      setCustomers(cu);
      setInvoices(inv);
      setKnowledge(kb);
      setFiles(fl);
      setSchedules(sc);
      setAuditLogs(au);
      setServiceOutputs(sv);
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (currentUser) => {
      setUser(currentUser);
      setAuthReady(true);
      if (!currentUser) {
        setProfile(null);
        return;
      }
      try {
        const p = await ensureUserProfile(currentUser);
        setProfile(p);
        setLanguage(p.language || 'ar');
        setTheme(p.theme || 'light');
        await loadWorkspaceData(currentUser.uid);
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : String(err));
      }
    });
    return unsub;
  }, [loadWorkspaceData]);

  const handleSignIn = async () => {
    setAuthError('');
    setSigningIn(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : String(err));
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await signOutUser();
    setTasks([]);
    setAgents([]);
    setApprovals([]);
    setLeads([]);
    setCustomers([]);
    setInvoices([]);
    setKnowledge([]);
    setFiles([]);
    setSchedules([]);
    setAuditLogs([]);
    setServiceOutputs([]);
  };

  const handleToggleLanguage = async () => {
    const next: Language = language === 'ar' ? 'en' : 'ar';
    setLanguage(next);
    if (user) {
      await updateUserPrefs(user.uid, { language: next }).catch(() => undefined);
    }
  };

  const handleToggleTheme = async () => {
    const next: ThemeMode = theme === 'light' ? 'dark' : 'light';
    setTheme(next);
    if (user) {
      await updateUserPrefs(user.uid, { theme: next }).catch(() => undefined);
    }
  };

  const dismissNotification = useCallback((id: string) => {
    setNotifications((prev) => prev.filter((n) => n.id !== id));
  }, []);

  const addNotification = useCallback(
    (type: AppNotification['type'], title: string, message: string) => {
      const id = `ntf-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const entry: AppNotification = {
        id,
        type,
        title,
        message,
        timestamp: new Date().toISOString(),
      };
      setNotifications((prev) => {
        // Deduplicate identical consecutive error messages to avoid alert spam
        if (prev.some((p) => p.type === type && p.title === title && p.message === message)) {
          return prev;
        }
        return [entry, ...prev].slice(0, 5);
      });
      if (type === 'info' || type === 'success') {
        window.setTimeout(() => {
          setNotifications((prev) => prev.filter((n) => n.id !== id));
        }, 6500);
      }
    },
    []
  );

  const sendReport = useCallback(
    async (params: {
      actionName: string;
      doingNow: string;
      completed: string;
      remaining: string;
      details?: string;
      errorReason?: string;
    }): Promise<EmailReportEntry> => {
      const fallbackSubject = `[أطلس] ${params.actionName}`;
      try {
        const token = await getAuthToken();
        const resp = await fetch('/api/atlas/report-email', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(params),
        });
        const data = (await resp.json()) as {
          sent?: boolean;
          subject?: string;
          to?: string;
          provider?: string;
          error?: string;
          timestamp?: string;
        };
        const entry: EmailReportEntry = {
          id: `rep-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          actionName: params.actionName,
          subject: data.subject || fallbackSubject,
          to: data.to || CENTRAL_OWNER_EMAIL,
          sent: Boolean(resp.ok && data.sent),
          provider: data.provider || 'none',
          error: data.error,
          timestamp: data.timestamp || new Date().toISOString(),
        };
        setEmailReports((prev) => [entry, ...prev].slice(0, 40));
        if (!entry.sent) {
          addNotification(
            'error',
            language === 'ar' ? 'تعذر إرسال تقرير البريد' : 'Email report failed',
            entry.error ||
              (language === 'ar'
                ? 'لم يتم إرسال الإيميل لعدم توفر إعدادات بريد صالحة.'
                : 'Email could not be sent due to missing email transport configuration.')
          );
        }
        return entry;
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        const entry: EmailReportEntry = {
          id: `rep-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          actionName: params.actionName,
          subject: fallbackSubject,
          to: CENTRAL_OWNER_EMAIL,
          sent: false,
          provider: 'none',
          error: errMsg,
          timestamp: new Date().toISOString(),
        };
        setEmailReports((prev) => [entry, ...prev].slice(0, 40));
        addNotification(
          'error',
          language === 'ar' ? 'تعذر إرسال تقرير البريد' : 'Email report failed',
          errMsg
        );
        return entry;
      }
    },
    [addNotification, language]
  );

  const handleDecisionWithAutoContinue = useCallback(
    async (apr: ApprovalRequest, decision: 'approved' | 'rejected', note: string) => {
      if (!user) return;
      const isAr = language === 'ar';
      try {
        await decideApproval(user.uid, apr.id, decision, note);
        const matchedTask = apr.relatedTaskId
          ? tasks.find((tk) => tk.id === apr.relatedTaskId)
          : undefined;

        if (decision === 'rejected') {
          if (matchedTask) {
            await updateTaskRecord(matchedTask.id, {
              status: 'cancelled',
              checkpoint: isAr ? 'تم رفض الطلب من المالك.' : 'Rejected by owner.',
            });
          }
          addNotification(
            'warning',
            isAr ? 'تم رفض الطلب' : 'Request rejected',
            apr.title
          );
          void sendReport({
            actionName: `رفض طلب: ${apr.title}`,
            doingNow: 'تم إيقاف الإجراء وعدم تنفيذه تنفيذاً لقرار المالك.',
            completed: `تسجيل قرار "ارفض" على طلب "${apr.title}".`,
            remaining: 'لا توجد خطوات معلقة لهذا الطلب.',
            details: note || undefined,
          });
          await loadWorkspaceData(user.uid);
          return;
        }

        // Approved flow -> alert inside app + auto-continue linked task steps via live Gemini
        addNotification(
          'success',
          isAr ? 'تمت الموافقة' : 'Approved',
          matchedTask
            ? isAr
              ? `تمت الموافقة على "${apr.title}" — جاري استكمال التنفيذ تلقائياً.`
              : `Approved "${apr.title}" — resuming execution automatically.`
            : apr.title
        );
        void sendReport({
          actionName: `موافقة المالك: ${apr.title}`,
          doingNow: matchedTask
            ? 'استكمال خطوات المهمة تلقائياً عبر Gemini بعد الموافقة.'
            : 'تم تسجيل موافقة المالك وإغلاق الطلب.',
          completed: `تسجيل قرار "موافق" على "${apr.title}".`,
          remaining: matchedTask ? 'إنهاء جميع الخطوات المتبقية وتحديث التقرير النهائي.' : 'لا يوجد.',
          details: note || undefined,
        });

        if (!matchedTask) {
          await loadWorkspaceData(user.uid);
          return;
        }

        const token = await getAuthToken();
        await updateTaskRecord(matchedTask.id, {
          status: 'running',
          errorMessage: '',
          checkpoint: isAr
            ? 'تمت الموافقة — جاري استكمال التنفيذ تلقائياً...'
            : 'Approved — auto-continuing execution...',
        });
        addNotification(
          'info',
          isAr ? 'جاري استكمال المهمة تلقائياً' : 'Continuing task',
          matchedTask.title
        );

        const updatedSteps = [...matchedTask.planSteps];
        const collectedOutputs: string[] = [];

        for (let i = 0; i < updatedSteps.length; i++) {
          const step = updatedSteps[i];
          if (step.status === 'completed') {
            if (step.output) {
              collectedOutputs.push(`### ${step.stepNumber}. ${step.title}\n${step.output}`);
            }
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
              taskTitle: matchedTask.title,
              stepTitle: step.title,
              originalPrompt: matchedTask.prompt,
              language: matchedTask.language,
            }),
          });
          const data = await resp.json();
          if (!resp.ok) {
            const realErr = String(data.error || `Step ${step.stepNumber} failed`);
            updatedSteps[i] = { ...step, status: 'failed' };
            if (matchedAgent) await bumpAgentStats(matchedAgent.id, false);
            await updateTaskRecord(matchedTask.id, {
              status: 'failed',
              planSteps: updatedSteps,
              errorMessage: realErr,
              checkpoint: isAr
                ? `توقف التنفيذ عند الخطوة ${step.stepNumber}: خطأ حقيقي`
                : `Failed at step ${step.stepNumber}`,
            });
            addNotification(
              'error',
              isAr ? 'فشل استكمال المهمة' : 'Task continuation failed',
              realErr
            );
            void sendReport({
              actionName: `خطأ أثناء استكمال مهمة: ${matchedTask.title}`,
              doingNow: `تنفيذ الخطوة ${step.stepNumber}: ${step.title}`,
              completed: `اكتملت ${collectedOutputs.length} خطوة قبل التوقف.`,
              remaining: 'إعادة المحاولة أو فحص سبب الخطأ.',
              errorReason: realErr,
            });
            await loadWorkspaceData(user.uid);
            return;
          }

          const outText = String(data.outputText || '').slice(0, 4000);
          updatedSteps[i] = {
            ...step,
            status: 'completed',
            output: outText,
          };
          collectedOutputs.push(`### ${step.stepNumber}. ${step.title}\n${outText}`);
          if (matchedAgent) await bumpAgentStats(matchedAgent.id, true);
          await bumpAiRequestCount(user.uid);
        }

        const combinedSummary = collectedOutputs.join('\n\n').slice(0, 12000);
        await updateTaskRecord(matchedTask.id, {
          status: 'completed',
          planSteps: updatedSteps,
          resultSummary: combinedSummary,
          checkpoint: isAr
            ? 'اكتملت جميع الخطوات تلقائياً بعد موافقة المالك.'
            : 'All steps completed automatically after approval.',
        });
        addNotification(
          'success',
          isAr ? 'اكتملت المهمة بعد الموافقة' : 'Task completed after approval',
          matchedTask.title
        );
        void sendReport({
          actionName: `اكتملت مهمة: ${matchedTask.title}`,
          doingNow: 'لا يوجد — اكتملت جميع الخطوات بنجاح.',
          completed: `تم تنفيذ جميع الخطوات (${updatedSteps.length}) تلقائياً بعد موافقة المالك.`,
          remaining: 'مراجعة المخرجات داخل التطبيق.',
          details: combinedSummary.slice(0, 2500),
        });
        await loadWorkspaceData(user.uid);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        addNotification('error', isAr ? 'خطأ أثناء تنفيذ القرار' : 'Decision error', msg);
        void sendReport({
          actionName: `خطأ في تنفيذ قرار موافقة: ${apr.title}`,
          doingNow: 'محاولة معالجة قرار المالك واستكمال التنفيذ.',
          completed: 'لا يوجد.',
          remaining: 'إعادة المحاولة بعد مراجعة السبب.',
          errorReason: msg,
        });
      }
    },
    [addNotification, agents, language, loadWorkspaceData, sendReport, tasks, user]
  );

  const handleSeedAgents = async () => {
    if (!user) return;
    setSeedingAgents(true);
    try {
      await seedTwentyAgents(user.uid);
      await loadWorkspaceData(user.uid);
      addNotification(
        'success',
        language === 'ar' ? 'تم تجهيز الوكلاء' : 'Agents initialized',
        language === 'ar' ? 'تم تفعيل الوكلاء المتخصصين بنجاح.' : 'Specialized agents are ready.'
      );
    } finally {
      setSeedingAgents(false);
    }
  };

  const copy = t(language);

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300">
        <Loader2 className="w-6 h-6 animate-spin" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen flex flex-col justify-center bg-slate-50 dark:bg-slate-950 px-4 py-10">
        <div className="max-w-4xl w-full mx-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden grid grid-cols-1 md:grid-cols-2 items-stretch">
          <div className="bg-slate-900 p-8 flex flex-col items-center justify-center gap-6 text-center">
            <div className="w-40 h-40 rounded-2xl overflow-hidden border border-slate-700 bg-slate-950">
              <img
                src={APP_BRAND_IMAGE}
                alt="أطلس"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>
            <div className="space-y-1">
              <h2 className="text-xl font-bold text-white tracking-tight">
                {copy.brand}
              </h2>
              <p className="text-xs text-slate-300">{copy.tagline}</p>
            </div>
          </div>

          <div className="p-8 md:p-10 flex flex-col justify-between gap-8">
            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleToggleLanguage}
                className="min-h-[38px] px-3 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                {language === 'ar' ? 'English' : 'عربي'}
              </button>
            </div>

            <div className="space-y-4">
              <h1 className="text-2xl md:text-3xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">
                {copy.auth.title}
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                {copy.auth.subtitle}
              </p>

              <button
                type="button"
                disabled={signingIn}
                onClick={handleSignIn}
                className="w-full min-h-[48px] px-5 rounded-xl bg-slate-900 dark:bg-amber-600 text-white text-sm font-semibold hover:opacity-90 transition-opacity disabled:opacity-50 inline-flex items-center justify-center gap-2"
              >
                {signingIn && <Loader2 className="w-4 h-4 animate-spin" />}
                {copy.auth.signInBtn}
              </button>

              {authError && (
                <p className="text-xs text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg p-3">
                  {authError}
                </p>
              )}
            </div>

            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-1.5 text-xs text-slate-500 dark:text-slate-400">
              <div className="flex items-center gap-1.5 text-slate-700 dark:text-slate-300 font-semibold">
                <ShieldCheck className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" />
                <span>{copy.auth.ownerNote}</span>
              </div>
              <div className="font-mono-tabular">{CENTRAL_OWNER_EMAIL}</div>
              <p>{copy.auth.securityNote}</p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const pendingApprovalsCount = approvals.filter((a) => a.decision === 'pending').length;

  return (
    <ShellLayout
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      language={language}
      onToggleLanguage={handleToggleLanguage}
      theme={theme}
      onToggleTheme={handleToggleTheme}
      userEmail={user.email || CENTRAL_OWNER_EMAIL}
      pendingApprovalsCount={pendingApprovalsCount}
      onSignOut={handleSignOut}
    >
      {loadingData && agents.length === 0 && tasks.length === 0 ? (
        <div className="flex items-center justify-center py-24 text-slate-500">
          <Loader2 className="w-5 h-5 animate-spin me-2" />
          <span className="text-sm">{copy.common.loading}</span>
        </div>
      ) : (
        <>
          {activeTab === 'dashboard' && (
            <DashboardView
              language={language}
              tasks={tasks}
              agents={agents}
              approvals={approvals}
              leads={leads}
              health={health}
              onNavigate={setActiveTab}
              onSeedAgents={handleSeedAgents}
              seeding={seedingAgents}
            />
          )}
          {activeTab === 'core' && (
            <CoreChatView
              uid={user.uid}
              language={language}
              agents={agents}
              tasks={tasks}
              knowledge={knowledge}
              onRefresh={() => loadWorkspaceData(user.uid)}
              onNotify={addNotification}
              onSendReport={sendReport}
            />
          )}
          {activeTab === 'computer' && (
            <ComputerView language={language} onNotify={addNotification} />
          )}
          {activeTab === 'avatars' && (
            <VirtualAvatarsView
              uid={user.uid}
              language={language}
              savedOutputs={serviceOutputs}
              onRefresh={() => loadWorkspaceData(user.uid)}
              onNotify={addNotification}
            />
          )}
          {activeTab === 'tools' && (
            <DigitalHandsView
              uid={user.uid}
              language={language}
              onRefresh={() => loadWorkspaceData(user.uid)}
              onNotify={addNotification}
              onSendReport={sendReport}
            />
          )}
          {activeTab === 'agents' && (
            <AgentsView
              uid={user.uid}
              language={language}
              agents={agents}
              seeding={seedingAgents}
              onSeedAgents={handleSeedAgents}
              onRefresh={() => loadWorkspaceData(user.uid)}
            />
          )}
          {activeTab === 'approvals' && (
            <ApprovalsView
              uid={user.uid}
              language={language}
              approvals={approvals}
              onRefresh={() => loadWorkspaceData(user.uid)}
              onDecisionWithAutoContinue={handleDecisionWithAutoContinue}
              onNotify={addNotification}
              onSendReport={sendReport}
            />
          )}
          {activeTab === 'crm' && (
            <CrmView
              uid={user.uid}
              language={language}
              leads={leads}
              customers={customers}
              invoices={invoices}
              onRefresh={() => loadWorkspaceData(user.uid)}
              onNotify={addNotification}
              onSendReport={sendReport}
            />
          )}
          {activeTab === 'services' && (
            <ServicesView
              uid={user.uid}
              language={language}
              outputs={serviceOutputs}
              onRefresh={() => loadWorkspaceData(user.uid)}
            />
          )}
          {activeTab === 'knowledge' && (
            <KnowledgeFilesView
              uid={user.uid}
              language={language}
              knowledge={knowledge}
              files={files}
              onRefresh={() => loadWorkspaceData(user.uid)}
            />
          )}
          {activeTab === 'monitoring' && (
            <MonitoringView
              uid={user.uid}
              language={language}
              health={health}
              onRefreshHealth={refreshHealth}
              schedules={schedules}
              auditLogs={auditLogs}
              aiRequestsCount={profile?.aiRequestsCount || 0}
              emailReports={emailReports}
              onRefresh={() => loadWorkspaceData(user.uid)}
              onSendReport={sendReport}
            />
          )}
          {activeTab === 'docs' && (
            <DocsExportView
              language={language}
              dataSnapshot={{
                tasks,
                agents,
                approvals,
                leads,
                customers,
                invoices,
                knowledge,
                files,
                schedules,
                auditLogs,
                serviceOutputs,
              }}
            />
          )}
        </>
      )}

      {/* In-app Notification Stack */}
      {notifications.length > 0 && (
        <div
          aria-live="polite"
          className="fixed bottom-[72px] lg:bottom-5 end-4 z-50 flex flex-col gap-2 w-[calc(100vw-2rem)] max-w-sm pointer-events-none"
        >
          {notifications.map((n) => {
            const Icon =
              n.type === 'success'
                ? CheckCircle2
                : n.type === 'error'
                ? XCircle
                : n.type === 'warning'
                ? AlertTriangle
                : Info;
            const tone =
              n.type === 'success'
                ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/95 text-emerald-900 dark:text-emerald-100'
                : n.type === 'error'
                ? 'border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/95 text-red-900 dark:text-red-100'
                : n.type === 'warning'
                ? 'border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/95 text-amber-950 dark:text-amber-100'
                : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/95 text-slate-900 dark:text-slate-100';
            return (
              <div
                key={n.id}
                className={`pointer-events-auto rounded-xl border p-3.5 shadow-lg flex items-start gap-2.5 ${tone}`}
              >
                <Icon className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="text-xs font-bold leading-snug">{n.title}</div>
                  <p className="text-xs opacity-90 leading-relaxed break-words whitespace-pre-wrap">
                    {n.message}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => dismissNotification(n.id)}
                  aria-label="Dismiss notification"
                  className="p-1 rounded-md opacity-70 hover:opacity-100 shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </ShellLayout>
  );
}
