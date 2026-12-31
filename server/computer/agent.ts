import crypto from 'node:crypto';
import type { ComputerManager } from './manager.ts';
import type { ComputerTaskResult, ComputerTaskTrace } from './tasks.ts';
import {
  buildComputerToolDeclarations,
  executeComputerTool,
  type ComputerToolContext,
} from './tools.ts';

export interface ComputerModelStep {
  type: string;
  id?: string;
  name?: string;
  arguments?: Record<string, unknown>;
}

export interface ComputerModelClient {
  interactions: {
    create(params: {
      model: string;
      system_instruction: string;
      input: unknown;
      tools: unknown;
      store: boolean;
    }): Promise<{ steps?: ComputerModelStep[]; output_text?: string }>;
  };
}

export interface RunComputerAgentParams {
  ai: ComputerModelClient;
  modelName: string;
  ownerUid: string;
  manager: ComputerManager;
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
  stepTimeoutMs?: number;
}

const EVIDENCE_TOOLS = new Set([
  'computer_run_command',
  'computer_read_page',
  'computer_screenshot',
  'computer_open_url',
]);

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  message: string,
  signal?: AbortSignal
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Task cancelled by owner.'));
      return;
    }
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      fn();
    };
    const onAbort = () => finish(() => reject(new Error('Task cancelled by owner.')));
    const timer = setTimeout(() => finish(() => reject(new Error(message))), timeoutMs);
    timer.unref?.();
    signal?.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => finish(() => resolve(value)),
      (err) => finish(() => reject(err))
    );
  });
}

function buildSystemInstruction(language: 'ar' | 'en'): string {
  const replyLanguage =
    language === 'ar'
      ? 'Respond in clear Arabic.'
      : 'Respond in clear concise English.';
  return `You are the Atlas Computer Agent. You operate a real isolated E2B desktop cloud computer.

Rules:
1. Plan first: state the plan in one short paragraph, then execute it with tools.
2. Cloud only: every command, file operation, browser action and screenshot must use the computer_* tools. Never claim that anything ran locally or on the app server.
3. Create the session once with computer_create_session, reuse its sessionId, and close it with computer_close_session when the task is done.
4. Desktop mouse/keyboard control requires owner approval. Call computer_request_desktop_control first for GUI tasks. If a tool returns requiresApproval=true, STOP and report the approval id. Never retry that action without an owner-approved approvalId.
5. Verify with real evidence: after writing code, run it with computer_run_command and report the real exit code, stdout and stderr. For web tasks, use computer_read_page and computer_screenshot. If verification fails, fix it and verify again.
6. Never fabricate outputs, exit codes, page text, screenshots or approvals. Report only tool results.
7. If E2B is unavailable, say so clearly and stop. Do not fall back to local execution.
8. ${replyLanguage}`;
}

export async function runComputerAgent(params: RunComputerAgentParams): Promise<ComputerTaskResult> {
  const {
    ai,
    modelName,
    ownerUid,
    manager,
    prompt,
    language,
    maxSteps,
    signal,
    isCancelled,
    onTrace,
    onOutput,
    onSessionId,
    onStatusNote,
  } = params;
  const stepTimeoutMs = Math.min(300_000, Math.max(10_000, params.stepTimeoutMs ?? 120_000));
  const tools = buildComputerToolDeclarations();
  const ctx: ComputerToolContext = {
    manager,
    ownerUid,
    sessionId: params.sessionId,
    signal,
    onOutput,
    onSessionId,
  };
  const history: Array<Record<string, unknown>> = [
    { type: 'user_input', content: [{ type: 'text', text: prompt }] },
  ];
  const traces: ComputerTaskTrace[] = [];

  try {
    for (let turn = 0; turn < maxSteps; turn++) {
      if (isCancelled()) {
        return {
          ok: false,
          verified: false,
          reply: '',
          stepsUsed: turn,
          cancelled: true,
          error: 'Owner stopped the task before it completed.',
        };
      }

      const interaction = await withTimeout(
        ai.interactions.create({
          model: modelName,
          system_instruction: buildSystemInstruction(language),
          input: history as never,
          tools: tools as never,
          store: false,
        }),
        stepTimeoutMs,
        `Model step timed out after ${stepTimeoutMs}ms.`,
        signal
      );

      const steps = interaction.steps ?? [];
      history.push(...(steps as unknown as Array<Record<string, unknown>>));
      const functionCalls = steps.filter((step) => step.type === 'function_call' && step.name);

      if (functionCalls.length === 0) {
        const finalText = (interaction.output_text || '').trim();
        const evidence = traces.filter((trace) => EVIDENCE_TOOLS.has(trace.tool));
        const lastEvidence = evidence[evidence.length - 1];
        const verified = Boolean(
          finalText && lastEvidence && lastEvidence.ok && lastEvidence.verified
        );
        return {
          ok: Boolean(finalText),
          verified,
          reply: finalText || 'The computer agent returned no final text.',
          stepsUsed: turn + 1,
          evidenceTraceIds: evidence.filter((trace) => trace.ok).map((trace) => trace.id),
          error: verified
            ? undefined
            : 'No successful cloud execution evidence was produced, so the task is not verified.',
        };
      }

      if (isCancelled()) {
        return {
          ok: false,
          verified: false,
          reply: '',
          stepsUsed: turn + 1,
          cancelled: true,
          error: 'Owner stopped the task before it completed.',
        };
      }

      // Desktop actions are stateful, so tool calls run sequentially.
      const resultSteps: Array<Record<string, unknown>> = [];
      for (const call of functionCalls) {
        if (isCancelled()) {
          return {
            ok: false,
            verified: false,
            reply: '',
            stepsUsed: turn + 1,
            cancelled: true,
            error: 'Owner stopped the task before it completed.',
          };
        }
        const started = Date.now();
        const outcome = await executeComputerTool(ctx, call.name!, call.arguments || {});
        const trace: ComputerTaskTrace = {
          ...outcome.trace,
          id: `ctrace-${crypto.randomBytes(6).toString('hex')}`,
          tool: call.name!,
          at: new Date().toISOString(),
          durationMs: Date.now() - started,
        };
        traces.push(trace);
        onTrace(trace);
        resultSteps.push({
          type: 'function_result',
          call_id: call.id,
          name: call.name!,
          result: JSON.stringify(outcome.result),
        });
      }
      history.push(...resultSteps);

      if (ctx.sessionId) onSessionId(ctx.sessionId);
      onStatusNote(`Step ${turn + 1}/${maxSteps} executed ${functionCalls.length} tool call(s).`);
    }

    return {
      ok: false,
      verified: false,
      reply: '',
      stepsUsed: maxSteps,
      error: `Step limit reached (${maxSteps}) before the agent produced a final verified answer.`,
      evidenceTraceIds: traces.filter((trace) => trace.ok).map((trace) => trace.id),
    };
  } catch (err) {
    return {
      ok: false,
      verified: false,
      reply: '',
      stepsUsed: 0,
      cancelled: isCancelled(),
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
