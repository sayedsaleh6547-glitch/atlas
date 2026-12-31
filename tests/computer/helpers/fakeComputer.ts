import crypto from 'node:crypto';
import type {
  ComputerCommandResult,
  ComputerFileEntry,
  ComputerPageReadResult,
  ComputerProvider,
  ComputerProviderStatus,
  ComputerReadResult,
  ComputerRuntime,
  ComputerRuntimeCommandOptions,
  ComputerWriteResult,
} from '../../../server/computer/types.ts';

export class FakeComputerRuntime implements ComputerRuntime {
  readonly providerId = 'e2b-desktop';
  readonly sandboxId = 'sbx-fake-desktop';
  readonly template = 'desktop';
  readonly resolution: [number, number] = [1024, 720];
  readonly commands: Array<{ command: string; timeoutMs: number; cwd?: string }> = [];
  readonly files = new Map<string, string>();
  readonly clicks: Array<{ x: number; y: number; button: string }> = [];
  readonly typed: string[] = [];
  readonly pressed: string[] = [];
  readonly scrolls: Array<{ direction: string; amount: number }> = [];
  readonly openedUrls: string[] = [];
  killed = false;
  streamUrl: string | undefined = 'https://stream.example/desktop';
  commandResult: Partial<ComputerCommandResult> = {};
  pageResult: Partial<ComputerPageReadResult> = {};

  async runCommand(
    command: string,
    options: ComputerRuntimeCommandOptions
  ): Promise<ComputerCommandResult> {
    this.commands.push({ command, timeoutMs: options.timeoutMs, cwd: options.cwd });
    const stdout = this.commandResult.stdout ?? `ran:${command}\n`;
    options.onStdout?.(stdout);
    if (this.commandResult.stderr) options.onStderr?.(this.commandResult.stderr);
    return {
      ok: true,
      command,
      stdout,
      stderr: '',
      exitCode: 0,
      durationMs: 5,
      timedOut: false,
      truncated: false,
      cancelled: false,
      ...this.commandResult,
    };
  }

  async writeFile(path: string, content: string): Promise<ComputerWriteResult> {
    this.files.set(path, content);
    const bytes = Buffer.from(content, 'utf8');
    return {
      path,
      byteLength: bytes.byteLength,
      sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
      durationMs: 1,
    };
  }

  async readTextFile(path: string, maxBytes: number): Promise<ComputerReadResult> {
    const content = this.files.get(path);
    if (content === undefined) throw new Error(`file not found: ${path}`);
    const bytes = Buffer.from(content, 'utf8');
    return {
      path,
      content: bytes.subarray(0, maxBytes).toString('utf8'),
      byteLength: bytes.byteLength,
      truncated: bytes.byteLength > maxBytes,
      sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
      durationMs: 1,
    };
  }

  async listFiles(path: string): Promise<ComputerFileEntry[]> {
    return [...this.files.keys()]
      .filter((key) => key.startsWith(path))
      .map((key) => ({
        name: key.split('/').pop() || key,
        path: key,
        kind: 'file' as const,
        sizeBytes: 1,
      }));
  }

  async screenshot(): Promise<{ bytes: Buffer; sha256: string; width: number; height: number }> {
    const bytes = Buffer.from('atlas-fake-desktop-png');
    return {
      bytes,
      sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
      width: 1024,
      height: 720,
    };
  }

  async click(x: number, y: number, button: 'left' | 'right' | 'middle'): Promise<void> {
    this.clicks.push({ x, y, button });
  }

  async type(text: string): Promise<void> {
    this.typed.push(text);
  }

  async press(key: string): Promise<void> {
    this.pressed.push(key);
  }

  async scroll(direction: 'up' | 'down', amount: number): Promise<void> {
    this.scrolls.push({ direction, amount });
  }

  async openUrl(url: string): Promise<{ command: ComputerCommandResult; browser: string }> {
    this.openedUrls.push(url);
    return {
      browser: 'google-chrome',
      command: {
        ok: true,
        command: `desktop.launch('google-chrome', '${url}')`,
        stdout: 'launched\n',
        stderr: '',
        exitCode: 0,
        durationMs: 2,
        timedOut: false,
        truncated: false,
        cancelled: false,
      },
    };
  }

  async readPage(url: string): Promise<ComputerPageReadResult> {
    return {
      url,
      title: 'Example Domain',
      text: 'Example Domain text',
      textLength: 19,
      truncated: false,
      httpStatus: 200,
      rendered: false,
      command: {
        ok: true,
        command: 'python3 /tmp/atlas_read_page.py',
        stdout: '{"ok":true}',
        stderr: '',
        exitCode: 0,
        durationMs: 10,
        timedOut: false,
        truncated: false,
        cancelled: false,
      },
      ...this.pageResult,
    };
  }

  async getStreamUrl(): Promise<string | undefined> {
    return this.streamUrl;
  }

  async kill(): Promise<boolean> {
    this.killed = true;
    return true;
  }

  async extendTimeout(): Promise<void> {}
}

export class FakeComputerProvider implements ComputerProvider {
  readonly id = 'e2b-desktop';
  readonly template = 'desktop';
  readonly resolution: [number, number] = [1024, 720];
  readonly runtime: FakeComputerRuntime;
  available = true;
  reason = '';

  constructor(runtime = new FakeComputerRuntime()) {
    this.runtime = runtime;
  }

  async createRuntime(): Promise<ComputerRuntime> {
    if (!this.available) throw new Error(this.reason || 'E2B_API_KEY is missing');
    return this.runtime;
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
