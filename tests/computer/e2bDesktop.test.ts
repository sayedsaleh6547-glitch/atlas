import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DesktopUnavailableError,
  E2BDesktopProvider,
  E2BDesktopRuntime,
  createE2BDesktopProviderFromEnv,
  type E2BDesktopFactoryOptions,
  type E2BDesktopSandboxLike,
} from '../../server/computer/e2bDesktop.ts';

// Code-level tests with a mocked E2B desktop client, not proof of E2B behavior.

type Outcome = { stdout?: string; stderr?: string; exitCode?: number; error?: string } | Error;

class MockHandle {
  killed = false;
  constructor(private readonly outcome: Outcome) {}
  async wait() {
    if (this.outcome instanceof Error) throw this.outcome;
    return this.outcome;
  }
  async kill() {
    this.killed = true;
    return true;
  }
}

class MockDesktop implements E2BDesktopSandboxLike {
  sandboxId = 'e2b-mock-desktop';
  readonly handle: MockHandle;
  readonly fileStore = new Map<string, Buffer>();
  readonly actions: string[] = [];
  killed = false;
  timeouts: number[] = [];
  launchError: Error | null = null;
  openError: Error | null = null;
  lastRun: { command: string; opts: Record<string, unknown> } | null = null;

  constructor(outcome: Outcome) {
    this.handle = new MockHandle(outcome);
  }

  commands = {
    run: async (
      command: string,
      opts: {
        background: true;
        cwd?: string;
        timeoutMs?: number;
        onStdout?: (chunk: string) => void;
        onStderr?: (chunk: string) => void;
      }
    ) => {
      this.lastRun = { command, opts: opts as unknown as Record<string, unknown> };
      if (command.includes('atlas_read_page.py')) {
        const payload = JSON.stringify({
          ok: true,
          status: 200,
          title: 'Example Domain',
          text: 'Example Domain text',
          textLength: 19,
        });
        opts.onStdout?.(payload + '\n');
        return {
          async wait() {
            return { stdout: payload + '\n', stderr: '', exitCode: 0 };
          },
          async kill() {
            return true;
          },
        };
      }
      const handle = this.handle;
      return {
        async wait() {
          const result = await handle.wait();
          if (result.stdout) opts.onStdout?.(result.stdout);
          if (result.stderr) opts.onStderr?.(result.stderr);
          return result;
        },
        async kill() {
          return handle.kill();
        },
      };
    },
  };

  files = {
    write: async (path: string, data: string | Uint8Array) => {
      this.fileStore.set(path, Buffer.from(data));
      return { path };
    },
    read: async (path: string) => {
      const bytes = this.fileStore.get(path);
      if (!bytes) throw new Error(`not found: ${path}`);
      return new Uint8Array(bytes);
    },
    list: async (path: string) => [
      { name: 'main.py', path: `${path}/main.py`, type: 'file', size: 12 },
      { name: 'src', path: `${path}/src`, type: 'dir', size: 0 },
    ],
  };

  async screenshot() {
    return new Uint8Array(Buffer.from('atlas-desktop-png'));
  }
  async leftClick(x?: number, y?: number) {
    this.actions.push(`left:${x},${y}`);
  }
  async rightClick(x?: number, y?: number) {
    this.actions.push(`right:${x},${y}`);
  }
  async middleClick(x?: number, y?: number) {
    this.actions.push(`middle:${x},${y}`);
  }
  async write(text: string) {
    this.actions.push(`type:${text}`);
  }
  async press(key: string | string[]) {
    this.actions.push(`press:${Array.isArray(key) ? key.join('+') : key}`);
  }
  async scroll(direction?: 'up' | 'down', amount?: number) {
    this.actions.push(`scroll:${direction}:${amount}`);
  }
  async open(fileOrUrl: string) {
    if (this.openError) throw this.openError;
    this.actions.push(`open:${fileOrUrl}`);
  }
  async launch(application: string, uri?: string) {
    if (this.launchError) throw this.launchError;
    this.actions.push(`launch:${application}:${uri}`);
  }
  async getCurrentWindowId() {
    return 'win-1';
  }
  async getWindowTitle() {
    return 'Example Domain';
  }
  async wait() {}
  stream = {
    started: false,
    async start() {
      this.started = true;
    },
    getUrl() {
      return 'https://stream.example/vnc';
    },
    getAuthKey() {
      return 'auth-key';
    },
  };
  async kill() {
    this.killed = true;
    return true;
  }
  async setTimeout(timeoutMs: number) {
    this.timeouts.push(timeoutMs);
  }
}

test('runtime maps stdout, stderr, exit code and duration', async () => {
  const client = new MockDesktop({ stdout: 'hello\n', stderr: 'warn\n', exitCode: 0 });
  const runtime = new E2BDesktopRuntime(client, 'desktop', [1024, 720]);
  const chunks: string[] = [];
  const result = await runtime.runCommand('echo hello', {
    timeoutMs: 12_000,
    cwd: '/home/user',
    onStdout: (chunk) => chunks.push(chunk),
  });
  assert.equal(result.ok, true);
  assert.equal(result.exitCode, 0);
  assert.equal(result.stdout, 'hello\n');
  assert.equal(result.stderr, 'warn\n');
  assert.deepEqual(chunks, ['hello\n']);
  assert.equal(client.lastRun?.opts.timeoutMs, 12_000);
  assert.equal(client.lastRun?.opts.cwd, '/home/user');
});

test('non-zero exit and timeout are reported, never success', async () => {
  const exitError = Object.assign(new Error('command failed'), {
    exitCode: 2,
    stdout: 'partial\n',
    stderr: 'boom\n',
  });
  const failing = new E2BDesktopRuntime(new MockDesktop(exitError), 'desktop', [1024, 720]);
  const failed = await failing.runCommand('exit 2', { timeoutMs: 5_000 });
  assert.equal(failed.ok, false);
  assert.equal(failed.exitCode, 2);

  const timeoutError = Object.assign(new Error('operation timed out'), { name: 'TimeoutError' });
  const timingOut = new E2BDesktopRuntime(new MockDesktop(timeoutError), 'desktop', [1024, 720]);
  const timedOut = await timingOut.runCommand('sleep 999', { timeoutMs: 1_000 });
  assert.equal(timedOut.ok, false);
  assert.equal(timedOut.timedOut, true);
});

test('abort kills the command and marks it cancelled', async () => {
  let release: (() => void) | undefined;
  const client = new MockDesktop({ stdout: '', exitCode: 0 });
  client.handle.wait = () =>
    new Promise((resolve) => {
      release = () => resolve({ stdout: '', stderr: '', exitCode: 0 });
    });
  const runtime = new E2BDesktopRuntime(client, 'desktop', [1024, 720]);
  const controller = new AbortController();
  const promise = runtime.runCommand('sleep 30', { timeoutMs: 30_000, signal: controller.signal });
  await new Promise((resolve) => setTimeout(resolve, 10));
  controller.abort();
  await new Promise((resolve) => setTimeout(resolve, 10));
  release?.();
  const result = await promise;
  assert.equal(client.handle.killed, true);
  assert.equal(result.cancelled, true);
  assert.equal(result.ok, false);
});

test('files, screenshot and desktop actions use the cloud sandbox', async () => {
  const client = new MockDesktop({ exitCode: 0 });
  const runtime = new E2BDesktopRuntime(client, 'desktop', [1024, 720]);
  const written = await runtime.writeFile('/home/user/a.txt', 'atlas-content');
  assert.equal(written.byteLength, 13);
  assert.match(written.sha256, /^[0-9a-f]{64}$/);
  const read = await runtime.readTextFile('/home/user/a.txt', 5);
  assert.equal(read.content, 'atlas');
  assert.equal(read.truncated, true);
  const listed = await runtime.listFiles('/home/user');
  assert.deepEqual(
    listed.map((entry) => ({ name: entry.name, kind: entry.kind })),
    [
      { name: 'main.py', kind: 'file' },
      { name: 'src', kind: 'dir' },
    ]
  );
  const shot = await runtime.screenshot();
  assert.equal(shot.bytes.toString('utf8'), 'atlas-desktop-png');
  await runtime.click(10, 20, 'right');
  await runtime.type('hello');
  await runtime.press('enter');
  await runtime.scroll('down', 2);
  assert.deepEqual(client.actions, ['right:10,20', 'type:hello', 'press:enter', 'scroll:down:2']);
  await runtime.extendTimeout(600_000);
  assert.deepEqual(client.timeouts, [600_000]);
});

test('openUrl launches a real browser and readPage parses sandbox output', async () => {
  const client = new MockDesktop({ exitCode: 0 });
  const runtime = new E2BDesktopRuntime(client, 'desktop', [1024, 720]);
  const opened = await runtime.openUrl('https://example.com');
  assert.equal(opened.browser, 'google-chrome');
  assert.equal(opened.command.ok, true);
  assert.ok(client.actions.some((action) => action.startsWith('launch:google-chrome:')));

  const page = await runtime.readPage('https://example.com');
  assert.equal(page.title, 'Example Domain');
  assert.equal(page.text, 'Example Domain text');
  assert.equal(page.httpStatus, 200);
  assert.equal(page.rendered, false);
  assert.equal(client.fileStore.has('/tmp/atlas_read_page.py'), true);
});

test('openUrl falls back to the default application, then fails clearly', async () => {
  const fallbackClient = new MockDesktop({ exitCode: 0 });
  fallbackClient.launchError = new Error('application not found');
  const fallbackRuntime = new E2BDesktopRuntime(fallbackClient, 'desktop', [1024, 720]);
  const fallback = await fallbackRuntime.openUrl('https://example.com');
  assert.equal(fallback.browser, 'default');

  const failingClient = new MockDesktop({ exitCode: 0 });
  failingClient.launchError = new Error('application not found');
  failingClient.openError = new Error('no default browser');
  const failingRuntime = new E2BDesktopRuntime(failingClient, 'desktop', [1024, 720]);
  await assert.rejects(() => failingRuntime.openUrl('https://example.com'), DesktopUnavailableError);
});

test('stream URL is returned when the desktop supports VNC', async () => {
  const client = new MockDesktop({ exitCode: 0 });
  const runtime = new E2BDesktopRuntime(client, 'desktop', [1024, 720]);
  assert.equal(await runtime.getStreamUrl(), 'https://stream.example/vnc');
});

test('provider passes the key to the factory and never exposes it', async () => {
  let captured: E2BDesktopFactoryOptions | null = null;
  const readCaptured = () => captured as E2BDesktopFactoryOptions;
  const provider = new E2BDesktopProvider({
    apiKey: 'e2b_test_secret_key',
    factory: async (options) => {
      captured = options;
      return new MockDesktop({ exitCode: 0 });
    },
  });
  assert.equal(provider.available, true);
  const runtime = await provider.createRuntime('owner-1');
  assert.equal(readCaptured().apiKey, 'e2b_test_secret_key');
  assert.equal(readCaptured().template, 'desktop');
  assert.equal(readCaptured().metadata.atlasOwner, 'owner-1');
  assert.equal(runtime.providerId, 'e2b-desktop');
  assert.equal(JSON.stringify(provider.status()).includes('e2b_test_secret_key'), false);
});

test('provider without a key refuses to create sandboxes', async () => {
  const provider = new E2BDesktopProvider({ apiKey: '' });
  assert.equal(provider.available, false);
  assert.match(provider.reason, /E2B_API_KEY/);
  await assert.rejects(() => provider.createRuntime('owner-1'), /E2B_API_KEY/);
});

test('provider reads E2B_API_KEY from the server environment', () => {
  const previous = process.env.E2B_API_KEY;
  process.env.E2B_API_KEY = 'env-only-key';
  try {
    const provider = createE2BDesktopProviderFromEnv();
    assert.equal(provider.available, true);
    assert.equal(provider.status().configured, true);
  } finally {
    if (previous === undefined) delete process.env.E2B_API_KEY;
    else process.env.E2B_API_KEY = previous;
  }
});
