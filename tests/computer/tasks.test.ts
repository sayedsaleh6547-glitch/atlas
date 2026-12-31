import assert from 'node:assert/strict';
import test from 'node:test';
import { ComputerManager } from '../../server/computer/manager.ts';
import {
  ComputerTaskManager,
  type ComputerTaskRunner,
  type ComputerTaskSnapshot,
  type ComputerTaskTrace,
} from '../../server/computer/tasks.ts';
import { FakeComputerProvider, FakeComputerRuntime } from './helpers/fakeComputer.ts';

// Code-level tests with a fake runner/transport, not proof of E2B behavior.

function trace(overrides: Partial<ComputerTaskTrace> = {}): ComputerTaskTrace {
  return {
    id: 'trace-1',
    tool: 'computer_run_command',
    at: new Date().toISOString(),
    durationMs: 10,
    ok: true,
    verified: true,
    summary: 'Ran command (exit=0)',
    ...overrides,
  };
}

async function waitForStatus(
  manager: ComputerTaskManager,
  taskId: string,
  statuses: ComputerTaskSnapshot['status'][],
  timeoutMs = 3_000
): Promise<ComputerTaskSnapshot> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const task = manager.get('user-a', taskId);
    if (statuses.includes(task.status)) return task;
    if (Date.now() > deadline) {
      throw new Error(`Task stayed in status ${task.status}; expected ${statuses.join('|')}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

test('verified task completes only with execution evidence', async () => {
  const runner: ComputerTaskRunner = async (input) => {
    input.onOutput('stdout', 'exit=0\n');
    input.onTrace(trace());
    return { ok: true, verified: true, reply: 'Tests passed', stepsUsed: 2, evidenceTraceIds: ['trace-1'] };
  };
  const manager = new ComputerTaskManager({ runner });
  const created = manager.create({
    ownerUid: 'user-a',
    prompt: 'run tests',
    language: 'en',
  });
  const finished = await waitForStatus(manager, created.id, ['completed', 'failed']);
  assert.equal(finished.status, 'completed');
  assert.equal(finished.result?.verified, true);
  assert.equal(finished.terminal.length, 1);
});

test('unverified runner result is failed, never success', async () => {
  const runner: ComputerTaskRunner = async () => ({
    ok: true,
    verified: false,
    reply: 'Looks done but nothing was verified.',
    stepsUsed: 1,
  });
  const manager = new ComputerTaskManager({ runner });
  const created = manager.create({ ownerUid: 'user-a', prompt: 'do something', language: 'en' });
  const finished = await waitForStatus(manager, created.id, ['completed', 'failed']);
  assert.equal(finished.status, 'failed');
  assert.match(String(finished.error), /verified/i);
});

test('stop cancels a running task', async () => {
  const runner: ComputerTaskRunner = (input) =>
    new Promise((resolve) => {
      input.signal.addEventListener('abort', () => {
        resolve({ ok: false, verified: false, reply: '', stepsUsed: 0, cancelled: true });
      });
    });
  const manager = new ComputerTaskManager({ runner });
  const created = manager.create({ ownerUid: 'user-a', prompt: 'long task', language: 'en' });
  await waitForStatus(manager, created.id, ['running']);
  const stopped = manager.stop('user-a', created.id);
  assert.equal(stopped.stopRequested, true);
  const finished = await waitForStatus(manager, created.id, ['cancelled', 'failed', 'completed']);
  assert.equal(finished.status, 'cancelled');
  assert.throws(() => manager.stop('user-b', created.id), /not found/);
});

test('pending approvals mark the task awaiting_approval', async () => {
  const runtime = new FakeComputerRuntime();
  const computerManager = new ComputerManager({ provider: new FakeComputerProvider(runtime) });
  const runner: ComputerTaskRunner = async (input) => {
    const session = await computerManager.createSession('user-a');
    input.onSessionId(session.id);
    const result = await computerManager.exec('user-a', session.id, { command: 'pip install requests' });
    assert.equal(result.approval?.status, 'pending');
    return { ok: false, verified: false, reply: 'Waiting for approval.', stepsUsed: 1 };
  };
  const manager = new ComputerTaskManager({ runner, computerManager });
  const created = manager.create({ ownerUid: 'user-a', prompt: 'install requests', language: 'en' });
  const finished = await waitForStatus(manager, created.id, ['awaiting_approval', 'failed', 'completed']);
  assert.equal(finished.status, 'awaiting_approval');
  assert.equal(finished.pendingApprovalIds.length, 1);
});

test('stop cancels a task waiting for approval', async () => {
  const runtime = new FakeComputerRuntime();
  const computerManager = new ComputerManager({ provider: new FakeComputerProvider(runtime) });
  const runner: ComputerTaskRunner = async (input) => {
    const session = await computerManager.createSession('user-a');
    input.onSessionId(session.id);
    await computerManager.exec('user-a', session.id, { command: 'pip install requests' });
    return { ok: false, verified: false, reply: 'Waiting for approval.', stepsUsed: 1 };
  };
  const manager = new ComputerTaskManager({ runner, computerManager });
  const created = manager.create({ ownerUid: 'user-a', prompt: 'install', language: 'en' });
  const waiting = await waitForStatus(manager, created.id, ['awaiting_approval', 'failed', 'completed']);
  assert.equal(waiting.status, 'awaiting_approval');
  const stopped = manager.stop('user-a', created.id);
  assert.equal(stopped.status, 'cancelled');
  assert.equal(stopped.completedAt !== undefined, true);
});

test('concurrent task limit is enforced per owner', async () => {
  const runner: ComputerTaskRunner = (input) =>
    new Promise((resolve) => {
      input.signal.addEventListener('abort', () => {
        resolve({ ok: false, verified: false, reply: '', stepsUsed: 0, cancelled: true });
      });
    });
  const manager = new ComputerTaskManager({ runner, maxConcurrentPerOwner: 1 });
  const first = manager.create({ ownerUid: 'user-a', prompt: 'task one', language: 'en' });
  await waitForStatus(manager, first.id, ['running']);
  assert.throws(
    () => manager.create({ ownerUid: 'user-a', prompt: 'task two', language: 'en' }),
    /active computer tasks/
  );
  manager.stop('user-a', first.id);
  await waitForStatus(manager, first.id, ['cancelled', 'failed', 'completed']);
});

test('empty prompts are rejected', () => {
  const runner: ComputerTaskRunner = async () => ({ ok: true, verified: true, reply: '', stepsUsed: 0 });
  const manager = new ComputerTaskManager({ runner });
  assert.throws(
    () => manager.create({ ownerUid: 'user-a', prompt: '   ', language: 'en' }),
    /prompt is required/
  );
});
