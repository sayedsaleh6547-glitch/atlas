import crypto from 'node:crypto';
import type { ComputerManager } from './manager.ts';
import type { ComputerToolTrace } from './tools.ts';

export type ComputerTaskStatus =
  | 'queued'
  | 'running'
  | 'awaiting_approval'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface ComputerTaskTrace extends ComputerToolTrace {
  id: string;
  tool: string;
  at: string;
  durationMs: number;
}

export interface ComputerTaskStep {
  id: string;
  index: number;
  at: string;
  type: 'status' | 'tool' | 'approval' | 'final' | 'error';
  title: string;
  detail?: string;
  ok?: boolean;
  tool?: string;
  durationMs?: number;
}

export interface ComputerTerminalChunk {
  at: string;
  stream: 'stdout' | 'stderr' | 'system';
  text: string;
}

export interface ComputerTaskResult {
  ok: boolean;
  verified: boolean;
  reply: string;
  stepsUsed: number;
  cancelled?: boolean;
  error?: string;
  evidenceTraceIds?: string[];
}

export interface ComputerTaskRunnerInput {
  ownerUid: string;
  prompt: string;
  language: 'ar' | 'en';
  maxSteps: number;
  sessionId?: string;
  signal: AbortSignal;
  isCancelled: () => boolean;
  onTrace: (trace: ComputerTaskTrace) => void;
  onOutput: (stream: 'stdout' | 'stderr', chunk: string) => void;
  onSessionId: (sessionId: string | undefined) => void;
  onStatusNote: (note: string) => void;
}

export type ComputerTaskRunner = (input: ComputerTaskRunnerInput) => Promise<ComputerTaskResult>;

export interface ComputerTaskSnapshot {
  id: string;
  prompt: string;
  language: 'ar' | 'en';
  status: ComputerTaskStatus;
  sessionId?: string;
  maxSteps: number;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  stopRequested: boolean;
  steps: ComputerTaskStep[];
  traces: ComputerTaskTrace[];
  terminal: ComputerTerminalChunk[];
  pendingApprovalIds: string[];
  result?: ComputerTaskResult;
  error?: string;
}

interface ComputerTaskRecord {
  id: string;
  ownerUid: string;
  prompt: string;
  language: 'ar' | 'en';
  status: ComputerTaskStatus;
  sessionId?: string;
  maxSteps: number;
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
  stopRequested: boolean;
  steps: ComputerTaskStep[];
  traces: ComputerTaskTrace[];
  terminal: ComputerTerminalChunk[];
  pendingApprovalIds: string[];
  result?: ComputerTaskResult;
  error?: string;
  cancelRequested: boolean;
  controller?: AbortController;
}

export interface ComputerTaskManagerOptions {
  runner: ComputerTaskRunner;
  computerManager?: ComputerManager;
  now?: () => number;
  maxSteps?: number;
  taskTimeoutMs?: number;
  taskTtlMs?: number;
  maxConcurrentPerOwner?: number;
}

export class ComputerTaskNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ComputerTaskNotFoundError';
  }
}

const MAX_TERMINAL_CHUNKS = 400;
const MAX_TERMINAL_CHARS = 60_000;
const MAX_STEPS = 120;

export class ComputerTaskManager {
  private readonly tasks = new Map<string, ComputerTaskRecord>();
  private readonly runner: ComputerTaskRunner;
  private readonly computerManager?: ComputerManager;
  private readonly now: () => number;
  private readonly maxSteps: number;
  private readonly taskTimeoutMs: number;
  private readonly taskTtlMs: number;
  private readonly maxConcurrentPerOwner: number;

  constructor(options: ComputerTaskManagerOptions) {
    this.runner = options.runner;
    this.computerManager = options.computerManager;
    this.now = options.now ?? (() => Date.now());
    this.maxSteps = Math.min(20, Math.max(1, options.maxSteps ?? 10));
    this.taskTimeoutMs = options.taskTimeoutMs ?? 10 * 60_000;
    this.taskTtlMs = options.taskTtlMs ?? 60 * 60_000;
    this.maxConcurrentPerOwner = options.maxConcurrentPerOwner ?? 1;
  }

  create(input: {
    ownerUid: string;
    prompt: string;
    language: 'ar' | 'en';
    sessionId?: string;
    maxSteps?: number;
  }): ComputerTaskSnapshot {
    const prompt = String(input.prompt || '').trim();
    if (!prompt) throw new Error('Computer task prompt is required.');
    if (prompt.length > 4000) throw new Error('Computer task prompt exceeds 4000 characters.');
    this.sweep();

    const active = [...this.tasks.values()].filter(
      (task) =>
        task.ownerUid === input.ownerUid &&
        (task.status === 'queued' ||
          task.status === 'running' ||
          task.status === 'awaiting_approval')
    );
    if (active.length >= this.maxConcurrentPerOwner) {
      throw new Error(
        `You already have ${active.length} active computer tasks. Stop one before starting another.`
      );
    }

    const createdAt = this.now();
    const task: ComputerTaskRecord = {
      id: `ctask-${crypto.randomBytes(8).toString('hex')}`,
      ownerUid: input.ownerUid,
      prompt,
      language: input.language,
      status: 'queued',
      sessionId: input.sessionId,
      maxSteps: Math.min(20, Math.max(1, input.maxSteps ?? this.maxSteps)),
      createdAt,
      updatedAt: createdAt,
      stopRequested: false,
      steps: [],
      traces: [],
      terminal: [],
      pendingApprovalIds: [],
      cancelRequested: false,
    };
    this.tasks.set(task.id, task);
    this.addStep(task, {
      type: 'status',
      title: 'Task queued',
      detail: `Max steps: ${task.maxSteps}`,
    });
    void this.runTask(task);
    return this.toSnapshot(task);
  }

  get(ownerUid: string, taskId: string): ComputerTaskSnapshot {
    this.sweep();
    const task = this.tasks.get(taskId);
    if (!task || task.ownerUid !== ownerUid) {
      throw new ComputerTaskNotFoundError(`Computer task ${taskId} was not found.`);
    }
    return this.toSnapshot(task);
  }

  list(ownerUid: string, limit = 20): ComputerTaskSnapshot[] {
    this.sweep();
    return [...this.tasks.values()]
      .filter((task) => task.ownerUid === ownerUid)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, limit)
      .map((task) => this.toSnapshot(task));
  }

  stop(ownerUid: string, taskId: string): ComputerTaskSnapshot {
    const task = this.tasks.get(taskId);
    if (!task || task.ownerUid !== ownerUid) {
      throw new ComputerTaskNotFoundError(`Computer task ${taskId} was not found.`);
    }
    if (
      task.status === 'queued' ||
      task.status === 'running' ||
      task.status === 'awaiting_approval'
    ) {
      task.stopRequested = true;
      task.cancelRequested = true;
      task.updatedAt = this.now();
      task.controller?.abort();
      this.addStep(task, {
        type: 'status',
        title: 'Stop requested by owner',
        detail: 'The agent loop exits before the next step and in-flight sandbox commands are killed.',
      });
      if (task.status === 'awaiting_approval') {
        task.status = 'cancelled';
        task.completedAt = this.now();
        this.addStep(task, {
          type: 'status',
          title: 'Task cancelled while awaiting approval',
          detail: 'No approval was consumed and no success is reported.',
        });
      }
    }
    return this.toSnapshot(task);
  }

  sweep(): string[] {
    const removed: string[] = [];
    const cutoff = this.now() - this.taskTtlMs;
    for (const [id, task] of this.tasks) {
      const finished =
        task.status === 'completed' || task.status === 'failed' || task.status === 'cancelled';
      if (finished && (task.completedAt ?? task.updatedAt) < cutoff) {
        this.tasks.delete(id);
        removed.push(id);
      }
    }
    return removed;
  }

  private async runTask(task: ComputerTaskRecord): Promise<void> {
    if (task.cancelRequested) {
      task.status = 'cancelled';
      task.completedAt = this.now();
      task.updatedAt = this.now();
      this.addStep(task, {
        type: 'status',
        title: 'Task cancelled before start',
        detail: 'No tool call was executed.',
      });
      return;
    }
    task.status = 'running';
    task.updatedAt = this.now();
    this.addStep(task, { type: 'status', title: 'Task running', detail: 'Computer agent loop started' });

    const controller = new AbortController();
    task.controller = controller;
    const timer = setTimeout(() => {
      task.cancelRequested = true;
      controller.abort();
      task.updatedAt = this.now();
      this.addStep(task, {
        type: 'error',
        title: 'Task timeout',
        detail: `Task exceeded ${Math.round(this.taskTimeoutMs / 1000)}s and was stopped.`,
      });
    }, this.taskTimeoutMs);
    timer.unref?.();

    try {
      const result = await this.runner({
        ownerUid: task.ownerUid,
        prompt: task.prompt,
        language: task.language,
        maxSteps: task.maxSteps,
        sessionId: task.sessionId,
        signal: controller.signal,
        isCancelled: () => task.cancelRequested,
        onTrace: (trace) => this.recordTrace(task, trace),
        onOutput: (stream, chunk) => this.recordOutput(task, stream, chunk),
        onSessionId: (sessionId) => {
          task.sessionId = sessionId;
          task.updatedAt = this.now();
        },
        onStatusNote: (note) => this.addStep(task, { type: 'status', title: note }),
      });

      task.result = result;
      task.pendingApprovalIds = this.collectPendingApprovals(task);
      if (task.cancelRequested || result.cancelled) {
        task.status = 'cancelled';
        this.addStep(task, {
          type: 'status',
          title: 'Task cancelled',
          detail: 'No success is reported for a cancelled task.',
        });
      } else if (result.ok && result.verified) {
        task.status = 'completed';
        this.addStep(task, {
          type: 'final',
          title: 'Task completed with verified cloud evidence',
          detail: result.reply.slice(0, 1500),
          ok: true,
        });
      } else if (task.pendingApprovalIds.length > 0) {
        task.status = 'awaiting_approval';
        this.addStep(task, {
          type: 'approval',
          title: 'Owner approval required',
          detail: `Pending approval ids: ${task.pendingApprovalIds.join(', ')}`,
          ok: false,
        });
      } else {
        task.status = 'failed';
        task.error = result.error || 'The agent finished without verified cloud evidence.';
        this.addStep(task, {
          type: 'error',
          title: 'Task failed verification',
          detail: task.error,
          ok: false,
        });
      }
      if (result.reply) {
        this.addStep(task, {
          type: 'final',
          title: 'Agent report',
          detail: result.reply.slice(0, 2000),
          ok: result.ok && result.verified,
        });
      }
    } catch (err) {
      task.status = task.cancelRequested ? 'cancelled' : 'failed';
      task.error = err instanceof Error ? err.message : String(err);
      this.addStep(task, { type: 'error', title: 'Task runner error', detail: task.error, ok: false });
    } finally {
      clearTimeout(timer);
      task.controller = undefined;
      task.completedAt = this.now();
      task.updatedAt = this.now();
    }
  }

  private collectPendingApprovals(task: ComputerTaskRecord): string[] {
    if (!this.computerManager) return [];
    try {
      return this.computerManager
        .listApprovals(task.ownerUid)
        .filter(
          (approval) =>
            approval.status === 'pending' &&
            (!task.sessionId || approval.sessionId === task.sessionId)
        )
        .map((approval) => approval.id);
    } catch {
      return [];
    }
  }

  private recordTrace(task: ComputerTaskRecord, trace: ComputerTaskTrace): void {
    task.traces.push(trace);
    task.updatedAt = this.now();
    this.addStep(task, {
      type: 'tool',
      title: trace.summary,
      detail: [trace.evidence, trace.error].filter(Boolean).join(' · ') || undefined,
      ok: trace.ok && trace.verified,
      tool: trace.tool,
      durationMs: trace.durationMs,
    });
    if (trace.tool === 'computer_run_command' && trace.evidence) {
      this.recordOutput(task, 'system', `$ ${trace.summary}`);
    }
  }

  private recordOutput(
    task: ComputerTaskRecord,
    stream: 'stdout' | 'stderr' | 'system',
    chunk: string
  ): void {
    if (!chunk) return;
    const totalChars = task.terminal.reduce((sum, entry) => sum + entry.text.length, 0);
    if (task.terminal.length >= MAX_TERMINAL_CHUNKS || totalChars >= MAX_TERMINAL_CHARS) return;
    const remaining = MAX_TERMINAL_CHARS - totalChars;
    task.terminal.push({
      at: new Date(this.now()).toISOString(),
      stream,
      text: chunk.length > remaining ? chunk.slice(0, remaining) : chunk,
    });
    task.updatedAt = this.now();
  }

  private addStep(
    task: ComputerTaskRecord,
    step: Omit<ComputerTaskStep, 'id' | 'index' | 'at'>
  ): void {
    if (task.steps.length >= MAX_STEPS) return;
    task.steps.push({
      id: `step-${task.steps.length + 1}-${crypto.randomBytes(3).toString('hex')}`,
      index: task.steps.length + 1,
      at: new Date(this.now()).toISOString(),
      ...step,
    });
    task.updatedAt = this.now();
  }

  private toSnapshot(task: ComputerTaskRecord): ComputerTaskSnapshot {
    return {
      id: task.id,
      prompt: task.prompt,
      language: task.language,
      status: task.status,
      sessionId: task.sessionId,
      maxSteps: task.maxSteps,
      createdAt: new Date(task.createdAt).toISOString(),
      updatedAt: new Date(task.updatedAt).toISOString(),
      completedAt: task.completedAt ? new Date(task.completedAt).toISOString() : undefined,
      stopRequested: task.stopRequested,
      steps: task.steps,
      traces: task.traces,
      terminal: task.terminal,
      pendingApprovalIds: task.pendingApprovalIds,
      result: task.result,
      error: task.error,
    };
  }
}
