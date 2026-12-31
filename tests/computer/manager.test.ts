import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ComputerManager,
  ComputerUnavailableError,
} from '../../server/computer/manager.ts';
import { ComputerPolicyError } from '../../server/computer/policy.ts';
import { FakeComputerProvider, FakeComputerRuntime } from './helpers/fakeComputer.ts';

// Code-level tests against a fake E2B transport. They do not prove E2B behavior.

function makeManager(options: {
  available?: boolean;
  runtime?: FakeComputerRuntime;
  now?: () => number;
  maxSessionsPerOwner?: number;
  idleTimeoutMs?: number;
} = {}) {
  const runtime = options.runtime ?? new FakeComputerRuntime();
  const provider = new FakeComputerProvider(runtime);
  provider.available = options.available ?? true;
  provider.reason = provider.available ? '' : 'E2B_API_KEY is not configured on the server.';
  const manager = new ComputerManager({
    provider,
    now: options.now,
    maxSessionsPerOwner: options.maxSessionsPerOwner ?? 1,
    idleTimeoutMs: options.idleTimeoutMs ?? 60_000,
  });
  return { manager, runtime, provider };
}

test('sessions fail clearly when E2B is not configured', async () => {
  const { manager } = makeManager({ available: false });
  await assert.rejects(() => manager.createSession('user-a'), ComputerUnavailableError);
  assert.equal(manager.status().configured, false);
});

test('session lifecycle is owner-scoped and enforces limits', async () => {
  const { manager, runtime } = makeManager();
  const session = await manager.createSession('user-a');
  assert.match(session.id, /^csess-/);
  assert.equal(session.template, 'desktop');
  assert.equal(manager.listSessions('user-a').length, 1);
  assert.equal(manager.listSessions('user-b').length, 0);
  assert.throws(() => manager.getSessionInfo('user-b', session.id), /not found/);
  await assert.rejects(() => manager.createSession('user-a'), /limit reached/);
  const closed = await manager.closeSession('user-a', session.id);
  assert.equal(closed.closed, true);
  assert.equal(runtime.killed, true);
});

test('shell results expose stdout, stderr, exit code and duration', async () => {
  const runtime = new FakeComputerRuntime();
  runtime.commandResult = { stdout: 'hello\n', stderr: 'warn\n', exitCode: 0 };
  const { manager } = makeManager({ runtime });
  const session = await manager.createSession('user-a');
  const result = await manager.exec('user-a', session.id, { command: 'echo hello', timeoutMs: 5_000 });
  assert.equal(result.ok, true);
  assert.equal(result.stdout, 'hello\n');
  assert.equal(result.stderr, 'warn\n');
  assert.equal(result.exitCode, 0);
  assert.equal(runtime.commands[0].timeoutMs, 5_000);
});

test('non-zero exit codes are reported', async () => {
  const runtime = new FakeComputerRuntime();
  runtime.commandResult = { ok: false, exitCode: 2, stderr: 'boom\n' };
  const { manager } = makeManager({ runtime });
  const session = await manager.createSession('user-a');
  const result = await manager.exec('user-a', session.id, { command: 'exit 2' });
  assert.equal(result.ok, false);
  assert.equal(result.exitCode, 2);
});

test('destructive commands do not reach E2B until the owner approves', async () => {
  const { manager, runtime } = makeManager();
  const session = await manager.createSession('user-a');
  const blocked = await manager.exec('user-a', session.id, { command: 'rm -rf /home/user/data' });
  assert.equal(blocked.approval?.status, 'pending');
  assert.equal(runtime.commands.length, 0);
  const approvalId = blocked.approval!.approvalId;
  manager.decideApproval('user-a', approvalId, 'approved');
  const executed = await manager.exec('user-a', session.id, {
    command: 'rm -rf /home/user/data',
    approvalId,
  });
  assert.equal(executed.approval?.status, 'consumed');
  assert.equal(runtime.commands.length, 1);
  await assert.rejects(
    () =>
      manager.exec('user-a', session.id, {
        command: 'rm -rf /home/user/data',
        approvalId,
      }),
    ComputerPolicyError
  );
});

test('desktop control is blocked until the owner approves', async () => {
  const { manager, runtime } = makeManager();
  const session = await manager.createSession('user-a');

  await assert.rejects(
    () => manager.click('user-a', session.id, 10, 20, 'left'),
    /Desktop control requires owner approval/
  );
  assert.equal(runtime.clicks.length, 0);

  const request = manager.requestDesktopControl('user-a', session.id);
  assert.equal(request.requiresApproval, true);
  const approvalId = request.approval!.approvalId;
  manager.decideApproval('user-a', approvalId, 'approved');

  await manager.click('user-a', session.id, 10, 20, 'left');
  await manager.type('user-a', session.id, 'atlas');
  await manager.press('user-a', session.id, 'enter');
  await manager.scroll('user-a', session.id, 'down', 2);
  assert.deepEqual(runtime.clicks, [{ x: 10, y: 20, button: 'left' }]);
  assert.deepEqual(runtime.typed, ['atlas']);
  assert.deepEqual(runtime.pressed, ['enter']);
  assert.deepEqual(runtime.scrolls, [{ direction: 'down', amount: 2 }]);
});

test('desktop control approval for one session does not unlock another', async () => {
  const { manager } = makeManager({ maxSessionsPerOwner: 2 });
  const first = await manager.createSession('user-a');
  const second = await manager.createSession('user-a');
  const request = manager.requestDesktopControl('user-a', first.id);
  manager.decideApproval('user-a', request.approval!.approvalId, 'approved');
  await manager.click('user-a', first.id, 1, 1, 'left');
  await assert.rejects(() => manager.click('user-a', second.id, 1, 1, 'left'), /owner approval/);
});

test('files stay inside the sandbox workspace and respect the size cap', async () => {
  const { manager, runtime } = makeManager();
  const session = await manager.createSession('user-a');
  const written = await manager.writeFile('user-a', session.id, 'notes/a.txt', 'atlas');
  assert.equal(written.resolvedPath, '/home/user/notes/a.txt');
  assert.equal(runtime.files.get('/home/user/notes/a.txt'), 'atlas');
  const read = await manager.readFile('user-a', session.id, 'notes/a.txt');
  assert.equal(read.content, 'atlas');
  await assert.rejects(
    () => manager.writeFile('user-a', session.id, '/etc/passwd', 'nope'),
    ComputerPolicyError
  );
  await assert.rejects(
    () => manager.writeFile('user-a', session.id, 'big.txt', 'x'.repeat(300_000)),
    /exceeds/
  );
});

test('screenshot becomes an owner-scoped artifact', async () => {
  const { manager } = makeManager();
  const session = await manager.createSession('user-a');
  const shot = await manager.screenshot('user-a', session.id);
  assert.equal(shot.ok, true);
  assert.equal(shot.artifact?.kind, 'screenshot');
  assert.match(shot.artifact!.sha256, /^[0-9a-f]{64}$/);
  assert.ok(shot.artifact!.dataUrl?.startsWith('data:image/png;base64,'));
  const artifacts = manager.listArtifacts('user-a', session.id);
  assert.equal(artifacts.length, 1);
  const fetched = manager.getArtifact('user-a', session.id, shot.artifact!.id);
  assert.equal(fetched.bytes.toString('utf8'), 'atlas-fake-desktop-png');
  assert.throws(() => manager.getArtifact('user-b', session.id, shot.artifact!.id), /not found/);
});

test('open URL and read page reject private targets', async () => {
  const { manager } = makeManager();
  const session = await manager.createSession('user-a');
  const request = manager.requestDesktopControl('user-a', session.id);
  manager.decideApproval('user-a', request.approval!.approvalId, 'approved');
  await assert.rejects(
    () => manager.openUrl('user-a', session.id, 'http://127.0.0.1/'),
    ComputerPolicyError
  );
  await assert.rejects(
    () => manager.readPage('user-a', session.id, 'file:///etc/passwd'),
    ComputerPolicyError
  );
});

test('idle sessions are swept and killed', async () => {
  let now = 1_000_000;
  const { manager, runtime } = makeManager({ now: () => now, idleTimeoutMs: 1_000 });
  const session = await manager.createSession('user-a');
  now += 5_000;
  assert.deepEqual(manager.sweep(), [session.id]);
  assert.equal(runtime.killed, true);
  assert.equal(manager.listSessions('user-a').length, 0);
});

test('stream URL is returned for the owner only', async () => {
  const { manager } = makeManager();
  const session = await manager.createSession('user-a');
  assert.equal(await manager.getStreamUrl('user-a', session.id), 'https://stream.example/desktop');
  await assert.rejects(() => manager.getStreamUrl('user-b', session.id), /not found/);
});
