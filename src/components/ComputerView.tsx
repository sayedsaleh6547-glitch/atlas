import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  CircleDot,
  FolderOpen,
  Globe,
  Keyboard,
  Loader2,
  Monitor,
  MousePointerClick,
  Play,
  RefreshCw,
  Square,
  Terminal,
  Trash2,
  XCircle,
} from 'lucide-react';
import { getAuthToken } from '../firebase';
import type { Language } from '../types';
import type {
  ComputerActionOutcome,
  ComputerApproval,
  ComputerArtifact,
  ComputerCommandResult,
  ComputerFileEntry,
  ComputerProviderStatus,
  ComputerSessionInfo,
  ComputerTaskSnapshot,
} from '../computer/types';

interface ComputerViewProps {
  language: Language;
  onNotify: (type: 'info' | 'success' | 'warning' | 'error', title: string, message: string) => void;
}

interface ComputerStatusPayload {
  ok: boolean;
  computer: ComputerProviderStatus;
  sessions: ComputerSessionInfo[];
  pendingApprovals: ComputerApproval[];
}

const ACTIVE_TASK_STATUSES = new Set(['queued', 'running', 'awaiting_approval']);

async function apiRequest<T>(
  path: string,
  init: { method?: string; body?: unknown } = {}
): Promise<T> {
  const token = await getAuthToken();
  const response = await fetch(path, {
    method: init.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throw new Error(String(data.error || `Request failed with HTTP ${response.status}`));
  }
  return data as T;
}

function statusTone(status: ComputerTaskSnapshot['status']): string {
  switch (status) {
    case 'completed':
      return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300';
    case 'failed':
      return 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300';
    case 'cancelled':
      return 'bg-slate-200 text-slate-800 dark:bg-slate-800 dark:text-slate-300';
    case 'awaiting_approval':
      return 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300';
    default:
      return 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300';
  }
}

export function ComputerView({ language, onNotify }: ComputerViewProps) {
  const isAr = language === 'ar';
  const [status, setStatus] = useState<ComputerStatusPayload | null>(null);
  const [statusError, setStatusError] = useState('');
  const [busy, setBusy] = useState('');
  const [task, setTask] = useState<ComputerTaskSnapshot | null>(null);
  const [prompt, setPrompt] = useState('');
  const [maxSteps, setMaxSteps] = useState(10);
  const [command, setCommand] = useState('echo "hello from atlas" && uname -a && pwd');
  const [commandResult, setCommandResult] = useState<ComputerCommandResult | null>(null);
  const [desktopUrl, setDesktopUrl] = useState('https://example.com');
  const [pageResult, setPageResult] = useState<ComputerActionOutcome | null>(null);
  const [clickX, setClickX] = useState(512);
  const [clickY, setClickY] = useState(360);
  const [typeText, setTypeText] = useState('');
  const [pressKey, setPressKey] = useState('enter');
  const [files, setFiles] = useState<ComputerFileEntry[]>([]);
  const [artifacts, setArtifacts] = useState<ComputerArtifact[]>([]);
  const [streamUrl, setStreamUrl] = useState('');
  const [grantedApprovals, setGrantedApprovals] = useState<Record<string, ComputerApproval>>({});
  const pollRef = useRef<number | null>(null);

  const sessions = status?.sessions || [];
  const activeSessionId = task?.sessionId || sessions[0]?.id || '';
  const activeSession = sessions.find((session) => session.id === activeSessionId);

  const refreshStatus = useCallback(async () => {
    try {
      const data = await apiRequest<ComputerStatusPayload>('/api/computer/status');
      setStatus(data);
      setStatusError('');
      return data;
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : String(err));
      return null;
    }
  }, []);

  const refreshArtifacts = useCallback(async (sessionId: string) => {
    if (!sessionId) {
      setArtifacts([]);
      return;
    }
    try {
      const data = await apiRequest<{ artifacts: ComputerArtifact[] }>(
        `/api/computer/sessions/${sessionId}/artifacts`
      );
      setArtifacts(data.artifacts || []);
    } catch {
      setArtifacts([]);
    }
  }, []);

  const refreshFiles = useCallback(async (sessionId: string) => {
    if (!sessionId) {
      setFiles([]);
      return;
    }
    try {
      const data = await apiRequest<{ files: ComputerFileEntry[] }>(
        `/api/computer/sessions/${sessionId}/files/list`,
        { method: 'POST', body: { path: '/home/user' } }
      );
      setFiles(data.files || []);
    } catch {
      setFiles([]);
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  useEffect(() => {
    if (!activeSessionId) {
      setArtifacts([]);
      setFiles([]);
      setStreamUrl('');
      return;
    }
    void refreshArtifacts(activeSessionId);
    void refreshFiles(activeSessionId);
  }, [activeSessionId, refreshArtifacts, refreshFiles]);

  useEffect(() => {
    if (!task || !ACTIVE_TASK_STATUSES.has(task.status)) {
      if (pollRef.current !== null) {
        window.clearInterval(pollRef.current);
        pollRef.current = null;
      }
      return;
    }
    if (pollRef.current !== null) return;
    pollRef.current = window.setInterval(async () => {
      try {
        const data = await apiRequest<{ task: ComputerTaskSnapshot }>(
          `/api/computer/tasks/${task.id}`
        );
        setTask(data.task);
        if (data.task.sessionId) {
          void refreshArtifacts(data.task.sessionId);
        }
        if (!ACTIVE_TASK_STATUSES.has(data.task.status)) {
          void refreshStatus();
          if (data.task.sessionId) {
            void refreshArtifacts(data.task.sessionId);
            void refreshFiles(data.task.sessionId);
          }
        }
      } catch (err) {
        setStatusError(err instanceof Error ? err.message : String(err));
      }
    }, 1500);
    return () => {
      if (pollRef.current !== null) {
        window.clearInterval(pollRef.current);
        pollRef.current = null;
      }
    };
  }, [task, refreshStatus, refreshArtifacts, refreshFiles]);

  const requireConfigured = (): boolean => {
    if (status?.computer.configured) return true;
    onNotify(
      'warning',
      isAr ? 'E2B غير مهيأ' : 'E2B not configured',
      status?.computer.reason || 'E2B_API_KEY is missing on the server.'
    );
    return false;
  };

  const handleCreateSession = async () => {
    if (!requireConfigured()) return;
    setBusy('create-session');
    try {
      const data = await apiRequest<{ session: ComputerSessionInfo }>('/api/computer/sessions', {
        method: 'POST',
        body: {},
      });
      await refreshStatus();
      onNotify(
        'success',
        isAr ? 'تم إنشاء الحاسوب السحابي' : 'Cloud computer created',
        `${data.session.id} · ${data.session.template}`
      );
    } catch (err) {
      onNotify('error', isAr ? 'فشل إنشاء الجلسة' : 'Session creation failed', String(err));
    } finally {
      setBusy('');
    }
  };

  const handleCloseSession = async (sessionId: string) => {
    setBusy(`close-${sessionId}`);
    try {
      await apiRequest(`/api/computer/sessions/${sessionId}`, { method: 'DELETE' });
      setStreamUrl('');
      await refreshStatus();
      onNotify('success', isAr ? 'تم إغلاق الجلسة' : 'Session closed', sessionId);
    } catch (err) {
      onNotify('error', isAr ? 'فشل إغلاق الجلسة' : 'Close failed', String(err));
    } finally {
      setBusy('');
    }
  };

  const handleStartTask = async () => {
    if (!prompt.trim()) return;
    if (!requireConfigured()) return;
    setBusy('start-task');
    setCommandResult(null);
    try {
      const data = await apiRequest<{ task: ComputerTaskSnapshot }>('/api/computer/tasks', {
        method: 'POST',
        body: {
          prompt: prompt.trim(),
          language,
          maxSteps,
          sessionId: sessions[0]?.id,
        },
      });
      setTask(data.task);
      onNotify('info', isAr ? 'بدأت المهمة' : 'Task started', data.task.id);
    } catch (err) {
      onNotify('error', isAr ? 'فشل بدء المهمة' : 'Task start failed', String(err));
    } finally {
      setBusy('');
    }
  };

  const handleStopTask = async () => {
    if (!task) return;
    setBusy('stop-task');
    try {
      const data = await apiRequest<{ task: ComputerTaskSnapshot }>(
        `/api/computer/tasks/${task.id}/stop`,
        { method: 'POST' }
      );
      setTask(data.task);
      onNotify('warning', isAr ? 'تم طلب الإيقاف' : 'Stop requested', task.id);
    } catch (err) {
      onNotify('error', isAr ? 'فشل طلب الإيقاف' : 'Stop failed', String(err));
    } finally {
      setBusy('');
    }
  };

  const handleRunCommand = async (approvalId?: string, commandOverride?: string) => {
    const sessionId = activeSessionId;
    if (!sessionId) {
      onNotify('warning', isAr ? 'لا توجد جلسة' : 'No session', 'Create a cloud computer first.');
      return;
    }
    setBusy('exec');
    try {
      const payload: Record<string, unknown> = {
        command: commandOverride ?? command,
        timeoutMs: 30_000,
      };
      if (approvalId) payload.approvalId = approvalId;
      const result = await apiRequest<ComputerCommandResult>(
        `/api/computer/sessions/${sessionId}/exec`,
        { method: 'POST', body: payload }
      );
      setCommandResult(result);
      await refreshStatus();
      void refreshFiles(sessionId);
      if (result.approval?.status === 'pending') {
        onNotify(
          'warning',
          isAr ? 'مطلوب موافقة المالك' : 'Owner approval required',
          result.approval.reasons.join(' · ')
        );
      }
    } catch (err) {
      onNotify('error', isAr ? 'فشل تنفيذ الأمر' : 'Command failed', String(err));
    } finally {
      setBusy('');
    }
  };

  const runDesktopAction = async (
    key: string,
    path: string,
    body: unknown,
    onResult?: (outcome: ComputerActionOutcome) => void
  ) => {
    const sessionId = activeSessionId;
    if (!sessionId) {
      onNotify('warning', isAr ? 'لا توجد جلسة' : 'No session', 'Create a cloud computer first.');
      return;
    }
    setBusy(key);
    try {
      const outcome = await apiRequest<ComputerActionOutcome>(
        `/api/computer/sessions/${sessionId}/desktop/${path}`,
        { method: 'POST', body }
      );
      onResult?.(outcome);
      await refreshStatus();
      void refreshArtifacts(sessionId);
      if (outcome.requiresApproval) {
        onNotify(
          'warning',
          isAr ? 'مطلوب موافقة المالك' : 'Owner approval required',
          outcome.approval?.reasons.join(' · ') || outcome.error || ''
        );
      } else if (!outcome.ok && outcome.error) {
        onNotify('error', isAr ? 'فشل إجراء سطح المكتب' : 'Desktop action failed', outcome.error);
      }
    } catch (err) {
      onNotify('error', isAr ? 'فشل إجراء سطح المكتب' : 'Desktop action failed', String(err));
    } finally {
      setBusy('');
    }
  };

  const handleRequestDesktopControl = async () => {
    const sessionId = activeSessionId;
    if (!sessionId) return;
    setBusy('request-control');
    try {
      const outcome = await apiRequest<ComputerActionOutcome>(
        `/api/computer/sessions/${sessionId}/desktop/request-control`,
        { method: 'POST' }
      );
      await refreshStatus();
      onNotify(
        'warning',
        isAr ? 'طلب تحكم قيد الموافقة' : 'Desktop control pending approval',
        outcome.approval?.approvalId || ''
      );
    } catch (err) {
      onNotify('error', isAr ? 'فشل الطلب' : 'Request failed', String(err));
    } finally {
      setBusy('');
    }
  };

  const handleShowStream = async () => {
    const sessionId = activeSessionId;
    if (!sessionId) return;
    setBusy('stream');
    try {
      const data = await apiRequest<{ streamUrl: string | null }>(
        `/api/computer/sessions/${sessionId}/stream`
      );
      if (!data.streamUrl) {
        onNotify(
          'warning',
          isAr ? 'البث غير متاح' : 'Stream unavailable',
          'The E2B desktop did not return a VNC stream URL.'
        );
        return;
      }
      setStreamUrl(data.streamUrl);
    } catch (err) {
      onNotify('error', isAr ? 'فشل البث' : 'Stream failed', String(err));
    } finally {
      setBusy('');
    }
  };

  const handleDecideApproval = async (approvalId: string, decision: 'approved' | 'rejected') => {
    setBusy(`approval-${approvalId}`);
    try {
      const data = await apiRequest<{ approval: ComputerApproval }>(
        `/api/computer/approvals/${approvalId}/decide`,
        { method: 'POST', body: { decision } }
      );
      if (decision === 'approved' && data.approval.kind === 'shell_command') {
        setGrantedApprovals((prev) => ({ ...prev, [approvalId]: data.approval }));
      }
      await refreshStatus();
      onNotify(
        decision === 'approved' ? 'success' : 'warning',
        isAr ? 'تم تسجيل القرار' : 'Decision recorded',
        `${approvalId}: ${decision}`
      );
    } catch (err) {
      onNotify('error', isAr ? 'فشل تسجيل القرار' : 'Decision failed', String(err));
    } finally {
      setBusy('');
    }
  };

  const pendingApprovals = status?.pendingApprovals || [];
  const computer = status?.computer;
  const taskActive = task ? ACTIVE_TASK_STATUSES.has(task.status) : false;
  const desktopControlEnabled = Boolean(activeSession?.desktopControlApprovedAt);

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold flex items-center gap-2">
              <Monitor className="w-5 h-5 text-amber-700 dark:text-amber-400" />
              {isAr ? 'حاسوب أطلس السحابي' : 'Atlas Cloud Computer'}
            </h1>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
              {isAr
                ? 'سطح مكتب E2B حقيقي ومعزول: أوامر، ملفات، متصفح، ماوس ولوحة مفاتيح ولقطات شاشة.'
                : 'Real isolated E2B desktop: shell, files, browser, mouse, keyboard and screenshots.'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void refreshStatus()}
              className="min-h-[38px] px-3 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {isAr ? 'تحديث' : 'Refresh'}
            </button>
            <button
              type="button"
              onClick={() => void handleCreateSession()}
              disabled={busy === 'create-session' || !computer?.configured}
              className="min-h-[38px] px-3 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-amber-600 text-white flex items-center gap-1.5 disabled:opacity-50"
            >
              {busy === 'create-session' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              {isAr ? 'جلسة جديدة' : 'New session'}
            </button>
          </div>
        </div>

        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4 text-xs">
          <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-2.5">
            <div className="text-slate-500 dark:text-slate-400">{isAr ? 'المزود' : 'Provider'}</div>
            <div className="font-semibold mt-0.5">{computer?.provider || 'e2b-desktop'}</div>
          </div>
          <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-2.5">
            <div className="text-slate-500 dark:text-slate-400">E2B_API_KEY</div>
            <div
              className={`font-semibold mt-0.5 ${
                computer?.configured
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-red-700 dark:text-red-400'
              }`}
            >
              {computer?.configured
                ? isAr
                  ? 'مهيأ على الخادم'
                  : 'Configured server-side'
                : isAr
                  ? 'غير مهيأ'
                  : 'Not configured'}
            </div>
          </div>
          <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-2.5">
            <div className="text-slate-500 dark:text-slate-400">{isAr ? 'القالب' : 'Template'}</div>
            <div className="font-mono-tabular mt-0.5">{computer?.template || 'desktop'}</div>
          </div>
          <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-2.5">
            <div className="text-slate-500 dark:text-slate-400">{isAr ? 'الدقة' : 'Resolution'}</div>
            <div className="font-mono-tabular mt-0.5">
              {computer ? `${computer.resolution[0]}x${computer.resolution[1]}` : '-'}
            </div>
          </div>
        </div>

        {computer && !computer.configured && (
          <div className="mt-3 rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 p-3 text-xs text-amber-900 dark:text-amber-300 flex gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{computer.reason || 'E2B_API_KEY is missing on the server.'}</span>
          </div>
        )}
        {statusError && (
          <div className="mt-3 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-3 text-xs text-red-800 dark:text-red-300">
            {statusError}
          </div>
        )}

        {sessions.length > 0 && (
          <div className="mt-3 space-y-2">
            {sessions.map((session) => (
              <div
                key={session.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-700 p-2.5 text-xs"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <CircleDot className="w-3.5 h-3.5 text-emerald-600" />
                  <span className="font-mono-tabular font-semibold">{session.id}</span>
                  <span className="text-slate-500 dark:text-slate-400">
                    {isAr ? 'ينتهي' : 'expires'} {new Date(session.expiresAt).toLocaleTimeString()}
                  </span>
                  <span className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5">
                    {session.desktopControlApprovedAt
                      ? isAr
                        ? 'التحكم مفعّل'
                        : 'control enabled'
                      : isAr
                        ? 'التحكم يحتاج موافقة'
                        : 'control needs approval'}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleShowStream()}
                    disabled={busy === 'stream'}
                    className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold flex items-center gap-1"
                  >
                    <Globe className="w-3.5 h-3.5" />
                    {isAr ? 'البث' : 'Live view'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCloseSession(session.id)}
                    disabled={busy === `close-${session.id}`}
                    className="min-h-[34px] px-2.5 rounded-lg border border-red-200 dark:border-red-900 text-red-700 dark:text-red-400 font-semibold flex items-center gap-1"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {isAr ? 'إغلاق' : 'Close'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {streamUrl && (
          <div className="mt-3 rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden">
            <iframe
              src={streamUrl}
              title="Atlas cloud desktop"
              className="w-full h-[420px] bg-black"
              sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
            />
          </div>
        )}
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
        <h2 className="text-sm font-bold mb-2">{isAr ? 'مهمة جديدة' : 'New computer task'}</h2>
        <textarea
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          rows={3}
          placeholder={
            isAr
              ? 'مثال: اكتب سكربت Python يحسب الأعداد الأولية تحت 100 وشغّله وأثبت النتيجة.'
              : 'e.g. Write a Python script that prints the primes below 100, run it, and report the real output.'
          }
          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent p-2.5 text-xs"
        />
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <label className="text-xs flex items-center gap-1.5">
            {isAr ? 'حد الخطوات' : 'Max steps'}
            <input
              type="number"
              min={1}
              max={20}
              value={maxSteps}
              onChange={(event) => setMaxSteps(Number(event.target.value))}
              className="w-16 rounded border border-slate-200 dark:border-slate-700 bg-transparent px-1.5 py-1 font-mono-tabular"
            />
          </label>
          <button
            type="button"
            onClick={() => void handleStartTask()}
            disabled={busy === 'start-task' || !prompt.trim() || !computer?.configured}
            className="min-h-[38px] px-3 text-xs font-semibold rounded-lg bg-amber-700 dark:bg-amber-600 text-white flex items-center gap-1.5 disabled:opacity-50"
          >
            {busy === 'start-task' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Play className="w-3.5 h-3.5" />
            )}
            {isAr ? 'تشغيل المهمة' : 'Run task'}
          </button>
          {task && taskActive && (
            <button
              type="button"
              onClick={() => void handleStopTask()}
              disabled={busy === 'stop-task'}
              className="min-h-[38px] px-3 text-xs font-semibold rounded-lg border border-red-300 dark:border-red-800 text-red-700 dark:text-red-400 flex items-center gap-1.5"
            >
              {busy === 'stop-task' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Square className="w-3.5 h-3.5" />
              )}
              {isAr ? 'إيقاف' : 'Stop'}
            </button>
          )}
          {task && (
            <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${statusTone(task.status)}`}>
              {task.status}
            </span>
          )}
          {task?.result?.verified && (
            <span className="text-[11px] text-emerald-700 dark:text-emerald-400 font-semibold flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5" />
              {isAr ? 'تم التحقق بأمر سحابي حقيقي' : 'Verified with real cloud evidence'}
            </span>
          )}
          {task?.result && !task.result.verified && task.status !== 'running' && task.status !== 'queued' && (
            <span className="text-[11px] text-red-700 dark:text-red-400 font-semibold flex items-center gap-1">
              <XCircle className="w-3.5 h-3.5" />
              {isAr ? 'لم يثبت التحقق' : 'Not verified'}
            </span>
          )}
        </div>
      </div>

      {task && (
        <div className="grid gap-4 lg:grid-cols-2">
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <h2 className="text-sm font-bold mb-2 flex items-center gap-1.5">
              <CircleDot className="w-4 h-4 text-amber-700 dark:text-amber-400" />
              {isAr ? 'خطوات المهمة' : 'Task steps'}
              <span className="font-mono-tabular text-[11px] text-slate-500">({task.steps.length})</span>
            </h2>
            <div className="space-y-2 max-h-[360px] overflow-y-auto pr-1">
              {task.steps.length === 0 && (
                <p className="text-xs text-slate-500">{isAr ? 'لا خطوات بعد' : 'No steps yet'}</p>
              )}
              {task.steps.map((step) => (
                <div
                  key={step.id}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 p-2 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-1.5">
                      {step.ok === true ? (
                        <CheckCircle2 className="w-3.5 h-3.5 mt-0.5 text-emerald-600 shrink-0" />
                      ) : step.ok === false ? (
                        <XCircle className="w-3.5 h-3.5 mt-0.5 text-red-600 shrink-0" />
                      ) : (
                        <CircleDot className="w-3.5 h-3.5 mt-0.5 text-slate-400 shrink-0" />
                      )}
                      <div>
                        <div className="font-semibold">{step.title}</div>
                        {step.detail && (
                          <div className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5 whitespace-pre-wrap break-words">
                            {step.detail}
                          </div>
                        )}
                        {step.tool && (
                          <div className="font-mono-tabular text-[10px] text-slate-500 mt-0.5">
                            {step.tool}
                            {typeof step.durationMs === 'number' ? ` · ${step.durationMs}ms` : ''}
                          </div>
                        )}
                      </div>
                    </div>
                    <span className="text-[10px] text-slate-500 shrink-0">
                      {new Date(step.at).toLocaleTimeString()}
                    </span>
                  </div>
                </div>
              ))}
            </div>
            {task.error && (
              <div className="mt-2 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-2 text-[11px] text-red-800 dark:text-red-300">
                {task.error}
              </div>
            )}
            {task.result?.reply && (
              <div className="mt-2 rounded-lg bg-slate-50 dark:bg-slate-800/60 p-2 text-[11px] whitespace-pre-wrap max-h-40 overflow-y-auto">
                {task.result.reply}
              </div>
            )}
          </section>

          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <h2 className="text-sm font-bold mb-2 flex items-center gap-1.5">
              <Terminal className="w-4 h-4 text-amber-700 dark:text-amber-400" />
              {isAr ? 'مخرجات الطرفية' : 'Terminal output'}
            </h2>
            <pre className="rounded-lg bg-slate-950 text-slate-100 p-2.5 text-[11px] font-mono-tabular max-h-[360px] overflow-auto whitespace-pre-wrap break-words">
              {task.terminal.length === 0
                ? isAr
                  ? 'لا مخرجات بعد.'
                  : 'No output yet.'
                : task.terminal
                    .map((chunk) =>
                      chunk.stream === 'stderr' ? `[stderr] ${chunk.text}` : chunk.text
                    )
                    .join('')}
            </pre>

            <h2 className="text-sm font-bold mt-4 mb-2 flex items-center gap-1.5">
              <Camera className="w-4 h-4 text-amber-700 dark:text-amber-400" />
              {isAr ? 'اللقطات والملفات' : 'Screenshots & artifacts'}
            </h2>
            {artifacts.length === 0 ? (
              <p className="text-xs text-slate-500">
                {isAr ? 'لا لقطات أو ملفات بعد.' : 'No screenshots or artifacts yet.'}
              </p>
            ) : (
              <div className="grid grid-cols-2 gap-2 max-h-64 overflow-y-auto">
                {artifacts.map((artifact) => (
                  <div
                    key={artifact.id}
                    className="rounded-lg border border-slate-200 dark:border-slate-700 p-1.5 text-[10px]"
                  >
                    {artifact.dataUrl ? (
                      <img
                        src={artifact.dataUrl}
                        alt={artifact.name}
                        className="w-full h-24 object-cover rounded"
                      />
                    ) : (
                      <div className="w-full h-24 rounded bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-500">
                        {artifact.kind}
                      </div>
                    )}
                    <div className="font-mono-tabular mt-1 break-all">{artifact.name}</div>
                    <div className="text-slate-500">
                      {(artifact.sizeBytes / 1024).toFixed(1)} KB · sha:{artifact.sha256.slice(0, 8)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {pendingApprovals.length > 0 && (
        <section className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 p-4">
          <h2 className="text-sm font-bold mb-2 flex items-center gap-1.5 text-amber-900 dark:text-amber-300">
            <AlertTriangle className="w-4 h-4" />
            {isAr ? 'موافقات المالك' : 'Owner approvals'}
          </h2>
          <div className="space-y-2">
            {pendingApprovals.map((approval) => (
              <div
                key={approval.id}
                className="rounded-lg bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-900 p-2.5 text-xs"
              >
                <div className="font-mono-tabular break-all">{approval.command}</div>
                <div className="text-[11px] text-slate-600 dark:text-slate-400 mt-1">
                  {approval.kind} · {approval.risk} · {approval.reasons.join(' · ')}
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void handleDecideApproval(approval.id, 'approved')}
                    disabled={busy === `approval-${approval.id}`}
                    className="min-h-[34px] px-2.5 rounded-lg bg-emerald-700 text-white font-semibold"
                  >
                    {isAr ? 'موافقة' : 'Approve'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDecideApproval(approval.id, 'rejected')}
                    disabled={busy === `approval-${approval.id}`}
                    className="min-h-[34px] px-2.5 rounded-lg border border-red-300 dark:border-red-800 text-red-700 dark:text-red-400 font-semibold"
                  >
                    {isAr ? 'رفض' : 'Reject'}
                  </button>
                  <span className="font-mono-tabular text-[10px] text-slate-500 self-center">
                    {approval.id}
                  </span>
                </div>
              </div>
            ))}
          </div>
          {Object.values(grantedApprovals).length > 0 && (
            <div className="mt-3 space-y-2">
              {Object.values(grantedApprovals).map((approval) => (
                <button
                  key={approval.id}
                  type="button"
                  onClick={() => {
                    setCommand(approval.command);
                    void handleRunCommand(approval.id, approval.command);
                    setGrantedApprovals((prev) => {
                      const next = { ...prev };
                      delete next[approval.id];
                      return next;
                    });
                  }}
                  disabled={busy === 'exec'}
                  className="w-full min-h-[34px] px-2.5 rounded-lg bg-slate-900 dark:bg-amber-600 text-white text-xs font-semibold text-start"
                >
                  {isAr ? 'تشغيل الأمر المعتمد: ' : 'Run approved command: '}
                  <span className="font-mono-tabular">{approval.command.slice(0, 90)}</span>
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <h2 className="text-sm font-bold mb-2 flex items-center gap-1.5">
            <Terminal className="w-4 h-4 text-amber-700 dark:text-amber-400" />
            {isAr ? 'أمر داخل الحاسوب السحابي' : 'Cloud sandbox command'}
          </h2>
          <textarea
            value={command}
            onChange={(event) => setCommand(event.target.value)}
            rows={2}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent p-2 text-xs font-mono-tabular"
          />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleRunCommand()}
              disabled={busy === 'exec' || !activeSessionId || !command.trim()}
              className="min-h-[34px] px-3 rounded-lg bg-slate-900 dark:bg-amber-600 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
            >
              {busy === 'exec' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              {isAr ? 'تنفيذ' : 'Run'}
            </button>
            <button
              type="button"
              onClick={() => void refreshFiles(activeSessionId)}
              className="min-h-[34px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold flex items-center gap-1.5"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              {isAr ? 'تحديث الملفات' : 'Refresh files'}
            </button>
          </div>
          {commandResult && (
            <div className="mt-2 rounded-lg bg-slate-950 text-slate-100 p-2.5 text-[11px] font-mono-tabular max-h-56 overflow-auto">
              <div className="text-slate-400">
                exit={commandResult.exitCode} · {commandResult.durationMs}ms
                {commandResult.timedOut ? ' · TIMEOUT' : ''}
                {commandResult.approval ? ` · approval=${commandResult.approval.status}` : ''}
              </div>
              {commandResult.stdout && (
                <pre className="whitespace-pre-wrap break-words">{commandResult.stdout}</pre>
              )}
              {commandResult.stderr && (
                <pre className="whitespace-pre-wrap break-words text-red-300">
                  {commandResult.stderr}
                </pre>
              )}
              {commandResult.error && <div className="text-amber-300">{commandResult.error}</div>}
            </div>
          )}
          {files.length > 0 && (
            <ul className="mt-2 max-h-40 overflow-y-auto text-[11px] font-mono-tabular space-y-0.5">
              {files.map((file) => (
                <li key={file.path} className="flex justify-between gap-2">
                  <span className="break-all">{file.path}</span>
                  <span className="text-slate-500 shrink-0">
                    {file.kind === 'dir' ? 'dir' : `${file.sizeBytes}B`}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <h2 className="text-sm font-bold mb-2 flex items-center gap-1.5">
            <Globe className="w-4 h-4 text-amber-700 dark:text-amber-400" />
            {isAr ? 'المتصفح وسطح المكتب' : 'Browser & desktop'}
          </h2>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleRequestDesktopControl()}
              disabled={!activeSessionId || desktopControlEnabled}
              className="min-h-[34px] px-3 rounded-lg border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-300 text-xs font-semibold disabled:opacity-50"
            >
              {desktopControlEnabled
                ? isAr
                  ? 'التحكم مفعّل'
                  : 'Control enabled'
                : isAr
                  ? 'طلب تفعيل التحكم'
                  : 'Request desktop control'}
            </button>
            <button
              type="button"
              onClick={() => void runDesktopAction('screenshot', 'screenshot', {}, () => undefined)}
              disabled={!activeSessionId || busy === 'screenshot'}
              className="min-h-[34px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
            >
              <Camera className="w-3.5 h-3.5" />
              {isAr ? 'لقطة شاشة' : 'Screenshot'}
            </button>
          </div>

          <div className="mt-3 space-y-2">
            <input
              value={desktopUrl}
              onChange={(event) => setDesktopUrl(event.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent p-2 text-xs"
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() =>
                  void runDesktopAction('open-url', 'open-url', { url: desktopUrl.trim() })
                }
                disabled={!activeSessionId || !desktopControlEnabled || busy === 'open-url'}
                className="min-h-[34px] px-3 rounded-lg bg-slate-900 dark:bg-amber-600 text-white text-xs font-semibold disabled:opacity-50"
              >
                {isAr ? 'فتح في المتصفح' : 'Open in browser'}
              </button>
              <button
                type="button"
                onClick={() =>
                  void runDesktopAction('read-page', 'read-page', { url: desktopUrl.trim() }, (outcome) =>
                    setPageResult(outcome)
                  )
                }
                disabled={!activeSessionId || busy === 'read-page'}
                className="min-h-[34px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold disabled:opacity-50"
              >
                {isAr ? 'قراءة الصفحة' : 'Read page'}
              </button>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-2">
            <label className="text-[11px] flex items-center gap-1">
              X
              <input
                type="number"
                value={clickX}
                onChange={(event) => setClickX(Number(event.target.value))}
                className="w-full rounded border border-slate-200 dark:border-slate-700 bg-transparent px-1.5 py-1 font-mono-tabular"
              />
            </label>
            <label className="text-[11px] flex items-center gap-1">
              Y
              <input
                type="number"
                value={clickY}
                onChange={(event) => setClickY(Number(event.target.value))}
                className="w-full rounded border border-slate-200 dark:border-slate-700 bg-transparent px-1.5 py-1 font-mono-tabular"
              />
            </label>
          </div>
          <button
            type="button"
            onClick={() =>
              void runDesktopAction('click', 'click', { x: clickX, y: clickY, button: 'left' })
            }
            disabled={!activeSessionId || !desktopControlEnabled || busy === 'click'}
            className="mt-2 min-h-[34px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
          >
            <MousePointerClick className="w-3.5 h-3.5" />
            {isAr ? 'نقر' : 'Click'}
          </button>

          <div className="mt-3 space-y-2">
            <input
              value={typeText}
              onChange={(event) => setTypeText(event.target.value)}
              placeholder={isAr ? 'نص للكتابة' : 'Text to type'}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent p-2 text-xs"
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void runDesktopAction('type', 'type', { text: typeText })}
                disabled={!activeSessionId || !desktopControlEnabled || !typeText || busy === 'type'}
                className="min-h-[34px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
              >
                <Keyboard className="w-3.5 h-3.5" />
                {isAr ? 'كتابة' : 'Type'}
              </button>
              <input
                value={pressKey}
                onChange={(event) => setPressKey(event.target.value)}
                className="w-28 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent p-2 text-xs font-mono-tabular"
              />
              <button
                type="button"
                onClick={() => void runDesktopAction('press', 'press', { key: pressKey })}
                disabled={!activeSessionId || !desktopControlEnabled || busy === 'press'}
                className="min-h-[34px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold disabled:opacity-50"
              >
                {isAr ? 'مفتاح' : 'Press'}
              </button>
            </div>
          </div>

          {pageResult && (
            <div className="mt-2 rounded-lg border border-slate-200 dark:border-slate-700 p-2 text-[11px] space-y-1">
              <div className="font-semibold">
                {pageResult.ok
                  ? `${pageResult.title} (HTTP ${pageResult.httpStatus})`
                  : pageResult.error}
              </div>
              {pageResult.text && (
                <pre className="whitespace-pre-wrap break-words max-h-40 overflow-auto text-slate-600 dark:text-slate-300">
                  {pageResult.text.slice(0, 3000)}
                </pre>
              )}
            </div>
          )}
          <p className="mt-2 text-[10px] text-slate-500 dark:text-slate-400">
            {isAr
              ? 'سطح المكتب هو قالب E2B الجاهز desktop. قراءة الصفحة تجلب HTML ولا تنفّذ JavaScript.'
              : 'The desktop uses the ready-made E2B `desktop` template. Page read fetches HTTP HTML and does not execute JavaScript.'}
          </p>
        </section>
      </div>
    </div>
  );
}
