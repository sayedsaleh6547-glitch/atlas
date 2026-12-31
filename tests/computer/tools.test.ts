import assert from 'node:assert/strict';
import test from 'node:test';
import { ComputerManager } from '../../server/computer/manager.ts';
import {
  buildComputerToolDeclarations,
  executeComputerTool,
  type ComputerToolContext,
} from '../../server/computer/tools.ts';
import { FakeComputerProvider, FakeComputerRuntime } from './helpers/fakeComputer.ts';

// Code-level tests against a fake E2B transport, not proof of E2B behavior.

function makeContext(runtime = new FakeComputerRuntime()) {
  const manager = new ComputerManager({ provider: new FakeComputerProvider(runtime) });
  const ctx: ComputerToolContext = { manager, ownerUid: 'user-a' };
  return { ctx, manager, runtime };
}

test('tool declarations cover shell, files, desktop and screenshots', () => {
  const names = buildComputerToolDeclarations()
    .map((declaration) => String(declaration.name))
    .sort();
  assert.deepEqual(names, [
    'computer_click',
    'computer_close_session',
    'computer_create_session',
    'computer_list_files',
    'computer_open_url',
    'computer_press',
    'computer_read_file',
    'computer_read_page',
    'computer_request_desktop_control',
    'computer_run_command',
    'computer_screenshot',
    'computer_scroll',
    'computer_type',
    'computer_write_file',
  ]);
});

test('create session and run command produce evidence traces', async () => {
  const { ctx, runtime } = makeContext();
  const created = await executeComputerTool(ctx, 'computer_create_session', {});
  assert.equal(created.result.ok, true);
  assert.ok(ctx.sessionId);

  const run = await executeComputerTool(ctx, 'computer_run_command', {
    command: 'python3 -c "print(2+2)"',
  });
  assert.equal(run.result.ok, true);
  assert.equal(run.result.exitCode, 0);
  assert.equal(run.trace.verified, true);
  assert.equal(runtime.commands.length, 1);
});

test('dangerous command is blocked and returns an approval id', async () => {
  const { ctx, runtime } = makeContext();
  await executeComputerTool(ctx, 'computer_create_session', {});
  const run = await executeComputerTool(ctx, 'computer_run_command', {
    command: 'npm install left-pad',
  });
  assert.equal(run.result.ok, false);
  assert.equal(run.result.requiresApproval, true);
  assert.equal(run.trace.verified, false);
  assert.equal(runtime.commands.length, 0);
});

test('desktop tools fail until desktop control is approved', async () => {
  const { ctx, runtime } = makeContext();
  await executeComputerTool(ctx, 'computer_create_session', {});

  const request = await executeComputerTool(ctx, 'computer_request_desktop_control', {});
  assert.equal(request.result.requiresApproval, true);
  const approvalId = (request.result.approval as { approvalId: string }).approvalId;

  const blocked = await executeComputerTool(ctx, 'computer_click', { x: 10, y: 10 });
  assert.equal(blocked.result.ok, false);
  assert.match(String(blocked.result.error), /owner approval/);
  assert.equal(runtime.clicks.length, 0);

  ctx.manager.decideApproval('user-a', approvalId, 'approved');
  const clicked = await executeComputerTool(ctx, 'computer_click', { x: 10, y: 10 });
  assert.equal(clicked.result.ok, true);
  assert.deepEqual(runtime.clicks, [{ x: 10, y: 10, button: 'left' }]);
});

test('file tools and screenshot work through the dispatcher', async () => {
  const { ctx } = makeContext();
  await executeComputerTool(ctx, 'computer_create_session', {});
  const written = await executeComputerTool(ctx, 'computer_write_file', {
    path: 'app/main.py',
    content: 'print("atlas")\n',
  });
  assert.equal(written.result.ok, true);
  const read = await executeComputerTool(ctx, 'computer_read_file', { path: 'app/main.py' });
  assert.equal(read.result.content, 'print("atlas")\n');
  const listed = await executeComputerTool(ctx, 'computer_list_files', {});
  assert.equal(listed.result.count, 1);
  const shot = await executeComputerTool(ctx, 'computer_screenshot', {});
  assert.equal(shot.result.ok, true);
  assert.ok((shot.result.artifact as { id: string }).id);
});

test('tools without a session fail clearly', async () => {
  const { ctx } = makeContext();
  const run = await executeComputerTool(ctx, 'computer_run_command', { command: 'echo hi' });
  assert.equal(run.result.ok, false);
  assert.match(String(run.result.error), /computer_create_session/);
});

test('unknown tools never report success', async () => {
  const { ctx } = makeContext();
  const result = await executeComputerTool(ctx, 'computer_launch_missiles', {});
  assert.equal(result.result.ok, false);
  assert.equal(result.trace.verified, false);
});
