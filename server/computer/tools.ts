import type { ComputerManager } from './manager.ts';
import { ComputerPolicyError } from './policy.ts';

export interface ComputerToolContext {
  manager: ComputerManager;
  ownerUid: string;
  sessionId?: string;
  signal?: AbortSignal;
  onOutput?: (stream: 'stdout' | 'stderr', chunk: string) => void;
  onSessionId?: (sessionId: string | undefined) => void;
}

export interface ComputerToolTrace {
  ok: boolean;
  verified: boolean;
  summary: string;
  evidence?: string;
  error?: string;
}

export interface ComputerToolOutcome {
  result: Record<string, unknown>;
  trace: ComputerToolTrace;
}

export const COMPUTER_TOOL_NAMES = [
  'computer_create_session',
  'computer_close_session',
  'computer_run_command',
  'computer_write_file',
  'computer_read_file',
  'computer_list_files',
  'computer_request_desktop_control',
  'computer_open_url',
  'computer_read_page',
  'computer_click',
  'computer_type',
  'computer_press',
  'computer_scroll',
  'computer_screenshot',
] as const;

export function isComputerTool(name: string): boolean {
  return (COMPUTER_TOOL_NAMES as readonly string[]).includes(name);
}

export function buildComputerToolDeclarations(): Array<Record<string, unknown>> {
  return [
    {
      type: 'function',
      name: 'computer_create_session',
      description:
        'Create the isolated E2B desktop cloud computer. All later tools run inside this sandbox, never on the app server.',
      parameters: {
        type: 'object',
        properties: {
          timeoutMs: { type: 'number', description: 'Sandbox lifetime in ms (60000-3600000)' },
        },
      },
    },
    {
      type: 'function',
      name: 'computer_close_session',
      description: 'Close and destroy the cloud computer sandbox.',
      parameters: {
        type: 'object',
        properties: { sessionId: { type: 'string' } },
      },
    },
    {
      type: 'function',
      name: 'computer_run_command',
      description:
        'Run a shell command inside the cloud sandbox and return real stdout, stderr, exit code and duration. High-risk commands return requiresApproval=true and must not be retried without an owner-approved approvalId.',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string' },
          cwd: { type: 'string', description: 'Absolute path under /home/user or /tmp' },
          timeoutMs: { type: 'number', description: '1000-120000 ms' },
          approvalId: { type: 'string', description: 'Only after the owner approved the exact command' },
        },
        required: ['command'],
      },
    },
    {
      type: 'function',
      name: 'computer_write_file',
      description: 'Write a UTF-8 text file inside the cloud sandbox (max 256 KB).',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' }, content: { type: 'string' } },
        required: ['path', 'content'],
      },
    },
    {
      type: 'function',
      name: 'computer_read_file',
      description: 'Read a text file inside the cloud sandbox.',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' }, maxBytes: { type: 'number' } },
        required: ['path'],
      },
    },
    {
      type: 'function',
      name: 'computer_list_files',
      description: 'List files inside the cloud sandbox (default /home/user).',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' } },
      },
    },
    {
      type: 'function',
      name: 'computer_request_desktop_control',
      description:
        'Request owner approval for mouse and keyboard control of the cloud desktop. Desktop actions fail until the owner approves.',
      parameters: { type: 'object', properties: {} },
    },
    {
      type: 'function',
      name: 'computer_open_url',
      description:
        'Open a public http(s) URL in the browser of the cloud desktop. Requires approved desktop control.',
      parameters: {
        type: 'object',
        properties: { url: { type: 'string' } },
        required: ['url'],
      },
    },
    {
      type: 'function',
      name: 'computer_read_page',
      description:
        'Fetch a public http(s) URL inside the cloud sandbox and return its title and visible text. This reads the HTTP HTML, not a JavaScript-rendered DOM.',
      parameters: {
        type: 'object',
        properties: { url: { type: 'string' } },
        required: ['url'],
      },
    },
    {
      type: 'function',
      name: 'computer_click',
      description:
        'Click at desktop coordinates. Requires approved desktop control. Take a screenshot first to find coordinates.',
      parameters: {
        type: 'object',
        properties: {
          x: { type: 'number' },
          y: { type: 'number' },
          button: { type: 'string', enum: ['left', 'right', 'middle'] },
        },
        required: ['x', 'y'],
      },
    },
    {
      type: 'function',
      name: 'computer_type',
      description: 'Type text at the current desktop focus. Requires approved desktop control.',
      parameters: {
        type: 'object',
        properties: { text: { type: 'string' } },
        required: ['text'],
      },
    },
    {
      type: 'function',
      name: 'computer_press',
      description: 'Press a key or combination (enter, tab, ctrl+c). Requires approved desktop control.',
      parameters: {
        type: 'object',
        properties: { key: { type: 'string' } },
        required: ['key'],
      },
    },
    {
      type: 'function',
      name: 'computer_scroll',
      description: 'Scroll the desktop. Requires approved desktop control.',
      parameters: {
        type: 'object',
        properties: {
          direction: { type: 'string', enum: ['up', 'down'] },
          amount: { type: 'number' },
        },
        required: ['direction'],
      },
    },
    {
      type: 'function',
      name: 'computer_screenshot',
      description: 'Capture a real PNG screenshot of the cloud desktop and store it as an artifact.',
      parameters: { type: 'object', properties: {} },
    },
  ];
}

function trace(
  ok: boolean,
  verified: boolean,
  summary: string,
  extra: { evidence?: string; error?: string } = {}
): ComputerToolTrace {
  return { ok, verified, summary, ...extra };
}

function requireSession(ctx: ComputerToolContext): string {
  if (!ctx.sessionId) {
    throw new ComputerPolicyError(
      'No cloud computer session. Call computer_create_session first and reuse its sessionId.'
    );
  }
  return ctx.sessionId;
}

export async function executeComputerTool(
  ctx: ComputerToolContext,
  name: string,
  rawArgs: Record<string, unknown>
): Promise<ComputerToolOutcome> {
  try {
    switch (name) {
      case 'computer_create_session': {
        const session = await ctx.manager.createSession(ctx.ownerUid, {
          timeoutMs: typeof rawArgs.timeoutMs === 'number' ? rawArgs.timeoutMs : undefined,
        });
        ctx.sessionId = session.id;
        ctx.onSessionId?.(session.id);
        return {
          result: { ok: true, sessionId: session.id, template: session.template, resolution: session.resolution },
          trace: trace(true, true, `Created E2B desktop session ${session.id}`, {
            evidence: `sandbox=${session.sandboxId} template=${session.template}`,
          }),
        };
      }

      case 'computer_close_session': {
        const sessionId =
          typeof rawArgs.sessionId === 'string' && rawArgs.sessionId
            ? rawArgs.sessionId
            : requireSession(ctx);
        const result = await ctx.manager.closeSession(ctx.ownerUid, sessionId);
        if (ctx.sessionId === sessionId) {
          ctx.sessionId = undefined;
          ctx.onSessionId?.(undefined);
        }
        return {
          result: { ok: result.closed, sessionId, closed: result.closed },
          trace: trace(result.closed, result.closed, `Closed cloud computer ${sessionId}`),
        };
      }

      case 'computer_run_command': {
        const sessionId = requireSession(ctx);
        const command = String(rawArgs.command ?? '');
        const result = await ctx.manager.exec(ctx.ownerUid, sessionId, {
          command,
          cwd: typeof rawArgs.cwd === 'string' ? rawArgs.cwd : undefined,
          timeoutMs: typeof rawArgs.timeoutMs === 'number' ? rawArgs.timeoutMs : undefined,
          approvalId: typeof rawArgs.approvalId === 'string' ? rawArgs.approvalId : undefined,
          signal: ctx.signal,
          onOutput: ctx.onOutput,
        });
        if (result.approval?.status === 'pending') {
          return {
            result: { ...result, requiresApproval: true },
            trace: trace(
              false,
              false,
              `Blocked ${result.approval.risk} risk command pending owner approval (${result.approval.approvalId})`,
              { error: result.error }
            ),
          };
        }
        return {
          result: { ...result },
          trace: trace(
            result.ok,
            result.ok,
            `Ran command (exit=${result.exitCode}, ${result.durationMs}ms)`,
            { evidence: result.stdout.slice(0, 500), error: result.error }
          ),
        };
      }

      case 'computer_write_file': {
        const sessionId = requireSession(ctx);
        const path = String(rawArgs.path ?? '');
        const content = String(rawArgs.content ?? '');
        const result = await ctx.manager.writeFile(ctx.ownerUid, sessionId, path, content);
        return {
          result: { ok: true, ...result },
          trace: trace(true, true, `Wrote ${result.byteLength} bytes to ${result.resolvedPath}`, {
            evidence: `sha256=${result.sha256}`,
          }),
        };
      }

      case 'computer_read_file': {
        const sessionId = requireSession(ctx);
        const result = await ctx.manager.readFile(
          ctx.ownerUid,
          sessionId,
          String(rawArgs.path ?? ''),
          typeof rawArgs.maxBytes === 'number' ? rawArgs.maxBytes : undefined
        );
        return {
          result: { ok: true, ...result },
          trace: trace(true, true, `Read ${result.byteLength} bytes from ${result.resolvedPath}`, {
            evidence: result.content.slice(0, 500),
          }),
        };
      }

      case 'computer_list_files': {
        const sessionId = requireSession(ctx);
        const path = typeof rawArgs.path === 'string' ? rawArgs.path : '/home/user';
        const files = await ctx.manager.listFiles(ctx.ownerUid, sessionId, path);
        return {
          result: { ok: true, path, count: files.length, files },
          trace: trace(true, true, `Listed ${files.length} entries in ${path}`),
        };
      }

      case 'computer_request_desktop_control': {
        const sessionId = requireSession(ctx);
        const outcome = ctx.manager.requestDesktopControl(ctx.ownerUid, sessionId);
        return {
          result: { ...outcome, requiresApproval: true },
          trace: trace(
            false,
            false,
            `Desktop control pending owner approval (${outcome.approval?.approvalId || 'unknown'})`
          ),
        };
      }

      case 'computer_open_url': {
        const sessionId = requireSession(ctx);
        const outcome = await ctx.manager.openUrl(ctx.ownerUid, sessionId, String(rawArgs.url ?? ''));
        return {
          result: { ...outcome },
          trace: trace(outcome.ok, outcome.ok, `Opened ${outcome.url} with ${outcome.browser}`, {
            error: outcome.error,
          }),
        };
      }

      case 'computer_read_page': {
        const sessionId = requireSession(ctx);
        const outcome = await ctx.manager.readPage(ctx.ownerUid, sessionId, String(rawArgs.url ?? ''));
        return {
          result: { ...outcome },
          trace: trace(
            outcome.ok,
            outcome.ok,
            outcome.ok
              ? `Read page "${outcome.title}" (${outcome.textLength} chars, HTTP ${outcome.httpStatus})`
              : `Page read failed`,
            { evidence: outcome.text?.slice(0, 500), error: outcome.error }
          ),
        };
      }

      case 'computer_click': {
        const sessionId = requireSession(ctx);
        const button = rawArgs.button === 'right' || rawArgs.button === 'middle' ? rawArgs.button : 'left';
        const outcome = await ctx.manager.click(
          ctx.ownerUid,
          sessionId,
          Number(rawArgs.x),
          Number(rawArgs.y),
          button
        );
        return {
          result: { ...outcome },
          trace: trace(
            outcome.ok,
            outcome.ok,
            `Clicked ${button} at (${Number(rawArgs.x)}, ${Number(rawArgs.y)})`,
            { error: outcome.error }
          ),
        };
      }

      case 'computer_type': {
        const sessionId = requireSession(ctx);
        const outcome = await ctx.manager.type(ctx.ownerUid, sessionId, String(rawArgs.text ?? ''));
        return {
          result: { ...outcome },
          trace: trace(outcome.ok, outcome.ok, 'Typed text on the cloud desktop', {
            error: outcome.error,
          }),
        };
      }

      case 'computer_press': {
        const sessionId = requireSession(ctx);
        const outcome = await ctx.manager.press(ctx.ownerUid, sessionId, String(rawArgs.key ?? ''));
        return {
          result: { ...outcome },
          trace: trace(outcome.ok, outcome.ok, `Pressed ${outcome.ok ? rawArgs.key : 'key'}`, {
            error: outcome.error,
          }),
        };
      }

      case 'computer_scroll': {
        const sessionId = requireSession(ctx);
        const direction = rawArgs.direction === 'up' ? 'up' : 'down';
        const amount = typeof rawArgs.amount === 'number' ? rawArgs.amount : 3;
        const outcome = await ctx.manager.scroll(ctx.ownerUid, sessionId, direction, amount);
        return {
          result: { ...outcome },
          trace: trace(outcome.ok, outcome.ok, `Scrolled ${direction} by ${amount}`, {
            error: outcome.error,
          }),
        };
      }

      case 'computer_screenshot': {
        const sessionId = requireSession(ctx);
        const outcome = await ctx.manager.screenshot(ctx.ownerUid, sessionId);
        return {
          result: { ...outcome },
          trace: trace(
            outcome.ok,
            outcome.ok,
            outcome.ok
              ? `Captured screenshot ${outcome.artifact?.id} (${outcome.artifact?.sizeBytes} bytes)`
              : 'Screenshot failed',
            { evidence: outcome.artifact?.sha256, error: outcome.error }
          ),
        };
      }

      default:
        return {
          result: { ok: false, error: `Unknown computer tool: ${name}` },
          trace: trace(false, false, `Unknown computer tool: ${name}`, {
            error: 'unknown_tool',
          }),
        };
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      result: { ok: false, error: message },
      trace: trace(false, false, `Tool ${name} failed`, { error: message }),
    };
  }
}
