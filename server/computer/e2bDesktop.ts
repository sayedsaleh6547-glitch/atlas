import crypto from 'node:crypto';
import type {
  ComputerCommandResult,
  ComputerFileEntry,
  ComputerFileKind,
  ComputerPageReadResult,
  ComputerProvider,
  ComputerProviderStatus,
  ComputerReadResult,
  ComputerRuntime,
  ComputerRuntimeCommandOptions,
  ComputerSessionCreateOptions,
  ComputerWriteResult,
} from './types.ts';

const MAX_CAPTURED_OUTPUT_CHARS = 30_000;
const MAX_PAGE_TEXT_CHARS = 20_000;
const READ_PAGE_SCRIPT = String.raw`
import sys, base64, json, re, urllib.request
from html.parser import HTMLParser

class PageParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.skip = 0
        self.in_title = False
        self.title_parts = []
        self.parts = []

    def handle_starttag(self, tag, attrs):
        if tag in ('script', 'style', 'noscript', 'template'):
            self.skip += 1
        if tag == 'title':
            self.in_title = True
        if tag in ('p', 'div', 'br', 'li', 'h1', 'h2', 'h3', 'h4', 'tr', 'section', 'article'):
            self.parts.append('\n')

    def handle_endtag(self, tag):
        if tag in ('script', 'style', 'noscript', 'template') and self.skip > 0:
            self.skip -= 1
        if tag == 'title':
            self.in_title = False

    def handle_data(self, data):
        if self.skip:
            return
        text = ' '.join(data.split())
        if not text:
            return
        if self.in_title:
            self.title_parts.append(text)
        else:
            self.parts.append(text + ' ')

def main():
    url = base64.b64decode(sys.argv[1]).decode('utf-8')
    try:
        req = urllib.request.Request(url, headers={'User-Agent': 'AtlasComputerAgent/1.0'})
        with urllib.request.urlopen(req, timeout=20) as response:
            raw = response.read(2_000_000)
            status = response.status
            charset = response.headers.get_content_charset() or 'utf-8'
        parser = PageParser()
        parser.feed(raw.decode(charset, errors='replace'))
        body = re.sub(r'[ \t]+', ' ', ''.join(parser.parts))
        body = re.sub(r'\n{3,}', '\n\n', body).strip()
        print(json.dumps({
            'ok': True,
            'status': status,
            'title': ' '.join(parser.title_parts).strip(),
            'text': body[:${MAX_PAGE_TEXT_CHARS}],
            'textLength': len(body),
        }))
    except Exception as exc:
        print(json.dumps({'ok': False, 'error': str(exc)[:500]}))

main()
`;

export interface E2BCommandResultLike {
  stdout?: string;
  stderr?: string;
  exitCode?: number;
  error?: string;
}

export interface E2BCommandHandleLike {
  wait(): Promise<E2BCommandResultLike>;
  kill(): Promise<boolean>;
}

export interface E2BEntryInfoLike {
  name: string;
  path: string;
  type?: string;
  size?: number;
}

/**
 * Structural subset of the ready-made E2B desktop sandbox used by Atlas.
 * Unit tests inject a fake implementation; production uses `Sandbox` from
 * `@e2b/desktop`, which runs on E2B's `desktop` template.
 */
export interface E2BDesktopSandboxLike {
  sandboxId: string;
  commands: {
    run(
      command: string,
      opts: {
        background: true;
        cwd?: string;
        timeoutMs?: number;
        onStdout?: (chunk: string) => void;
        onStderr?: (chunk: string) => void;
      }
    ): Promise<E2BCommandHandleLike>;
  };
  files: {
    write(path: string, data: string | Uint8Array): Promise<unknown>;
    read(path: string, opts: { format: 'bytes' }): Promise<Uint8Array>;
    list(path: string): Promise<E2BEntryInfoLike[]>;
  };
  screenshot(): Promise<Uint8Array>;
  leftClick(x?: number, y?: number): Promise<void>;
  rightClick(x?: number, y?: number): Promise<void>;
  middleClick(x?: number, y?: number): Promise<void>;
  write(text: string): Promise<void>;
  press(key: string | string[]): Promise<void>;
  scroll(direction?: 'up' | 'down', amount?: number): Promise<void>;
  open(fileOrUrl: string): Promise<void>;
  launch(application: string, uri?: string): Promise<void>;
  getCurrentWindowId(): Promise<string>;
  getWindowTitle(windowId: string): Promise<string>;
  wait(ms: number): Promise<void>;
  stream?: {
    start(opts?: { requireAuth?: boolean }): Promise<void>;
    getUrl(opts?: { authKey?: string }): string;
    getAuthKey?(): string;
  };
  kill(): Promise<boolean>;
  setTimeout(timeoutMs: number): Promise<void>;
}

export interface E2BDesktopFactoryOptions {
  apiKey: string;
  template: string;
  timeoutMs: number;
  resolution: [number, number];
  dpi: number;
  metadata: Record<string, string>;
}

export type E2BDesktopFactory = (
  options: E2BDesktopFactoryOptions
) => Promise<E2BDesktopSandboxLike>;

export const defaultE2BDesktopFactory: E2BDesktopFactory = async (options) => {
  const { Sandbox } = await import('@e2b/desktop');
  const sandbox = await Sandbox.create(options.template, {
    apiKey: options.apiKey,
    timeoutMs: options.timeoutMs,
    resolution: options.resolution,
    dpi: options.dpi,
    metadata: options.metadata,
  });
  return sandbox as unknown as E2BDesktopSandboxLike;
};

export class DesktopUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DesktopUnavailableError';
  }
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

function toKind(type: string | undefined): ComputerFileKind {
  if (type === 'file') return 'file';
  if (type === 'dir') return 'dir';
  return 'unknown';
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function looksLikeTimeout(err: unknown): boolean {
  const message = errorMessage(err).toLowerCase();
  const name = err instanceof Error ? err.name.toLowerCase() : '';
  return name.includes('timeout') || message.includes('timed out') || message.includes('timeout');
}

function isCommandResultLike(err: unknown): err is E2BCommandResultLike & { exitCode: number } {
  return Boolean(err) && typeof (err as { exitCode?: unknown }).exitCode === 'number';
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

class OutputCollector {
  private readonly chunks: string[] = [];
  private length = 0;
  truncated = false;

  push(chunk: string, sink?: (chunk: string) => void): void {
    if (!chunk) return;
    sink?.(chunk);
    if (this.length >= MAX_CAPTURED_OUTPUT_CHARS) {
      this.truncated = true;
      return;
    }
    const remaining = MAX_CAPTURED_OUTPUT_CHARS - this.length;
    const slice = chunk.length > remaining ? chunk.slice(0, remaining) : chunk;
    if (slice.length < chunk.length) this.truncated = true;
    this.chunks.push(slice);
    this.length += slice.length;
  }

  toString(): string {
    return this.chunks.join('');
  }
}

function syntheticResult(command: string, stdout = ''): ComputerCommandResult {
  return {
    ok: true,
    command,
    stdout,
    stderr: '',
    exitCode: 0,
    durationMs: 0,
    timedOut: false,
    truncated: false,
    cancelled: false,
  };
}

/**
 * Runtime over the ready-made E2B desktop template. Every method executes in
 * the cloud sandbox; nothing is executed on the app server or locally.
 */
export class E2BDesktopRuntime implements ComputerRuntime {
  readonly providerId = 'e2b-desktop';
  readonly sandboxId: string;
  readonly template: string;
  readonly resolution: [number, number];
  private readonly client: E2BDesktopSandboxLike;
  private streamPromise: Promise<string | undefined> | null = null;

  constructor(client: E2BDesktopSandboxLike, template: string, resolution: [number, number]) {
    this.client = client;
    this.sandboxId = client.sandboxId;
    this.template = template;
    this.resolution = resolution;
  }

  async runCommand(
    command: string,
    options: ComputerRuntimeCommandOptions
  ): Promise<ComputerCommandResult> {
    const started = Date.now();
    const stdout = new OutputCollector();
    const stderr = new OutputCollector();
    const timeoutMs = clamp(options.timeoutMs, 1_000, 120_000);

    let handle: E2BCommandHandleLike | null = null;
    let cancelled = false;
    let timedOut = false;

    const onAbort = () => {
      cancelled = true;
      void handle?.kill().catch(() => undefined);
    };
    options.signal?.addEventListener('abort', onAbort, { once: true });

    try {
      if (options.signal?.aborted) {
        return {
          ok: false,
          command,
          stdout: '',
          stderr: '',
          exitCode: -1,
          durationMs: Date.now() - started,
          timedOut: false,
          truncated: false,
          cancelled: true,
          error: 'Command cancelled before it started.',
        };
      }

      handle = await this.client.commands.run(command, {
        background: true,
        cwd: options.cwd,
        timeoutMs,
        onStdout: (chunk) => stdout.push(chunk, options.onStdout),
        onStderr: (chunk) => stderr.push(chunk, options.onStderr),
      });

      let hardTimer: ReturnType<typeof setTimeout> | undefined;
      const hardTimeout = new Promise<never>((_, reject) => {
        hardTimer = setTimeout(() => {
          timedOut = true;
          void handle?.kill().catch(() => undefined);
          reject(new Error(`Sandbox command hard timeout after ${timeoutMs}ms`));
        }, timeoutMs + 5_000);
        hardTimer.unref?.();
      });

      let result: E2BCommandResultLike;
      try {
        result = await Promise.race([handle.wait(), hardTimeout]);
      } finally {
        if (hardTimer) clearTimeout(hardTimer);
      }
      const exitCode = typeof result.exitCode === 'number' ? result.exitCode : 0;
      return {
        ok: exitCode === 0 && !result.error && !cancelled,
        command,
        stdout: stdout.toString() || (result.stdout || '').slice(0, MAX_CAPTURED_OUTPUT_CHARS),
        stderr: stderr.toString() || (result.stderr || '').slice(0, MAX_CAPTURED_OUTPUT_CHARS),
        exitCode,
        durationMs: Date.now() - started,
        timedOut,
        truncated: stdout.truncated || stderr.truncated,
        cancelled,
        error: result.error,
      };
    } catch (err) {
      if (isCommandResultLike(err)) {
        return {
          ok: false,
          command,
          stdout: stdout.toString() || (err.stdout || '').slice(0, MAX_CAPTURED_OUTPUT_CHARS),
          stderr: stderr.toString() || (err.stderr || '').slice(0, MAX_CAPTURED_OUTPUT_CHARS),
          exitCode: err.exitCode,
          durationMs: Date.now() - started,
          timedOut,
          truncated: stdout.truncated || stderr.truncated,
          cancelled,
          error: err.error,
        };
      }
      const timeout = timedOut || looksLikeTimeout(err);
      return {
        ok: false,
        command,
        stdout: stdout.toString(),
        stderr: stderr.toString(),
        exitCode: -1,
        durationMs: Date.now() - started,
        timedOut: timeout,
        truncated: stdout.truncated || stderr.truncated,
        cancelled,
        error: cancelled
          ? 'Command cancelled by owner.'
          : timeout
            ? `Sandbox command timed out after ${timeoutMs}ms.`
            : errorMessage(err),
      };
    } finally {
      options.signal?.removeEventListener('abort', onAbort);
    }
  }

  async writeFile(path: string, content: string): Promise<ComputerWriteResult> {
    const started = Date.now();
    const buf = Buffer.from(content, 'utf8');
    await this.client.files.write(path, buf);
    return {
      path,
      byteLength: buf.byteLength,
      sha256: crypto.createHash('sha256').update(buf).digest('hex'),
      durationMs: Date.now() - started,
    };
  }

  async readTextFile(path: string, maxBytes: number): Promise<ComputerReadResult> {
    const started = Date.now();
    const bytes = Buffer.from(await this.client.files.read(path, { format: 'bytes' }));
    const truncated = bytes.byteLength > maxBytes;
    return {
      path,
      content: bytes.subarray(0, maxBytes).toString('utf8'),
      byteLength: bytes.byteLength,
      truncated,
      sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
      durationMs: Date.now() - started,
    };
  }

  async listFiles(path: string): Promise<ComputerFileEntry[]> {
    const entries = await this.client.files.list(path);
    return entries.map((entry) => ({
      name: entry.name,
      path: entry.path,
      kind: toKind(entry.type),
      sizeBytes: typeof entry.size === 'number' ? entry.size : 0,
    }));
  }

  async screenshot(): Promise<{ bytes: Buffer; sha256: string; width?: number; height?: number }> {
    const bytes = Buffer.from(await this.client.screenshot());
    return {
      bytes,
      sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
      width: this.resolution[0],
      height: this.resolution[1],
    };
  }

  async click(x: number, y: number, button: 'left' | 'right' | 'middle'): Promise<void> {
    if (button === 'right') await this.client.rightClick(x, y);
    else if (button === 'middle') await this.client.middleClick(x, y);
    else await this.client.leftClick(x, y);
  }

  async type(text: string): Promise<void> {
    await this.client.write(text);
  }

  async press(key: string): Promise<void> {
    await this.client.press(key);
  }

  async scroll(direction: 'up' | 'down', amount: number): Promise<void> {
    await this.client.scroll(direction, amount);
  }

  async openUrl(url: string): Promise<{ command: ComputerCommandResult; browser: string }> {
    const attempts: string[] = [];
    for (const application of ['google-chrome', 'chromium', 'firefox']) {
      try {
        await this.client.launch(application, url);
        await this.client.wait(1_500);
        return {
          browser: application,
          command: syntheticResult(`desktop.launch('${application}', '${url}')`, `${application} launched\n`),
        };
      } catch (err) {
        attempts.push(`${application}: ${errorMessage(err)}`);
      }
    }
    try {
      await this.client.open(url);
      await this.client.wait(1_500);
      return {
        browser: 'default',
        command: syntheticResult(`desktop.open('${url}')`, 'opened with default application\n'),
      };
    } catch (err) {
      attempts.push(`open: ${errorMessage(err)}`);
    }
    throw new DesktopUnavailableError(
      `No browser could open the URL in the E2B desktop template. Attempts: ${attempts.join(' | ')}`
    );
  }

  async readPage(url: string): Promise<ComputerPageReadResult> {
    await this.client.files.write('/tmp/atlas_read_page.py', READ_PAGE_SCRIPT);
    const encoded = Buffer.from(url, 'utf8').toString('base64');
    const command = await this.runCommand(
      `python3 /tmp/atlas_read_page.py ${shellQuote(encoded)}`,
      { timeoutMs: 60_000 }
    );
    if (!command.ok) {
      throw new DesktopUnavailableError(
        `Page fetch failed inside the sandbox (exit=${command.exitCode}): ${command.stderr || command.error || 'unknown error'}`
      );
    }
    const lastLine = command.stdout.trim().split('\n').pop() || '{}';
    let parsed: {
      ok?: boolean;
      status?: number;
      title?: string;
      text?: string;
      textLength?: number;
      error?: string;
    };
    try {
      parsed = JSON.parse(lastLine);
    } catch {
      throw new DesktopUnavailableError('Page fetch returned a non-JSON response from the sandbox.');
    }
    if (!parsed.ok) {
      throw new DesktopUnavailableError(`Page fetch failed: ${parsed.error || 'unknown error'}`);
    }
    const text = String(parsed.text || '');
    return {
      url,
      title: String(parsed.title || ''),
      text,
      textLength: typeof parsed.textLength === 'number' ? parsed.textLength : text.length,
      truncated: text.length >= MAX_PAGE_TEXT_CHARS,
      httpStatus: typeof parsed.status === 'number' ? parsed.status : null,
      rendered: false,
      command,
    };
  }

  async getStreamUrl(): Promise<string | undefined> {
    if (!this.client.stream) return undefined;
    if (!this.streamPromise) {
      this.streamPromise = (async () => {
        try {
          await this.client.stream!.start({ requireAuth: true });
          const authKey = this.client.stream!.getAuthKey?.();
          return this.client.stream!.getUrl(authKey ? { authKey } : undefined);
        } catch {
          return undefined;
        }
      })();
    }
    return this.streamPromise;
  }

  async kill(): Promise<boolean> {
    return this.client.kill();
  }

  async extendTimeout(timeoutMs: number): Promise<void> {
    await this.client.setTimeout(clamp(timeoutMs, 10_000, 3_600_000));
  }
}

export interface E2BDesktopProviderOptions {
  apiKey?: string;
  factory?: E2BDesktopFactory;
  sandboxTimeoutMs?: number;
  resolution?: [number, number];
  dpi?: number;
}

/**
 * E2B desktop provider. `E2B_API_KEY` is read from the server environment only.
 * The template is E2B's ready-made `desktop` template; no custom template is
 * built or required by Atlas.
 */
export class E2BDesktopProvider implements ComputerProvider {
  readonly id = 'e2b-desktop';
  readonly available: boolean;
  readonly template: string;
  readonly resolution: [number, number];
  readonly reason: string;
  private readonly apiKey: string;
  private readonly factory: E2BDesktopFactory;
  private readonly sandboxTimeoutMs: number;
  private readonly dpi: number;

  constructor(options: E2BDesktopProviderOptions = {}) {
    this.apiKey = (options.apiKey ?? '').trim();
    this.template = 'desktop';
    this.resolution = options.resolution ?? [1024, 720];
    this.dpi = options.dpi ?? 96;
    this.factory = options.factory ?? defaultE2BDesktopFactory;
    this.sandboxTimeoutMs = clamp(options.sandboxTimeoutMs ?? 600_000, 60_000, 3_600_000);
    this.available = Boolean(this.apiKey);
    this.reason = this.available
      ? ''
      : 'E2B_API_KEY is not configured on the server. The cloud computer is disabled until it is set.';
  }

  async createRuntime(
    ownerUid: string,
    options: ComputerSessionCreateOptions = {}
  ): Promise<ComputerRuntime> {
    if (!this.available) {
      throw new DesktopUnavailableError(this.reason);
    }
    const timeoutMs = clamp(options.timeoutMs ?? this.sandboxTimeoutMs, 60_000, 3_600_000);
    const resolution = options.resolution ?? this.resolution;
    const client = await this.factory({
      apiKey: this.apiKey,
      template: this.template,
      timeoutMs,
      resolution,
      dpi: this.dpi,
      metadata: {
        atlasOwner: ownerUid,
        atlasPurpose: 'computer-agent',
      },
    });
    return new E2BDesktopRuntime(client, this.template, resolution);
  }

  status(): ComputerProviderStatus {
    return {
      provider: this.id,
      configured: this.available,
      template: this.template,
      resolution: this.resolution,
      reason: this.reason || undefined,
    };
  }
}

export function createE2BDesktopProviderFromEnv(
  options: E2BDesktopProviderOptions = {}
): E2BDesktopProvider {
  const resolution = parseResolution(process.env.E2B_DESKTOP_RESOLUTION);
  return new E2BDesktopProvider({
    apiKey: process.env.E2B_API_KEY,
    sandboxTimeoutMs: Number(process.env.E2B_DESKTOP_TIMEOUT_MS || 0) || undefined,
    resolution,
    ...options,
  });
}

function parseResolution(value: string | undefined): [number, number] | undefined {
  if (!value) return undefined;
  const match = /^(\d{3,4})x(\d{3,4})$/.exec(value.trim());
  if (!match) return undefined;
  return [Number(match[1]), Number(match[2])];
}
