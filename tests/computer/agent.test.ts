import assert from 'node:assert/strict';
import test from 'node:test';
import { runComputerAgent, type ComputerModelClient } from '../../server/computer/agent.ts';
import { ComputerManager } from '../../server/computer/manager.ts';
import type { ComputerTaskTrace } from '../../server/computer/tasks.ts';
import { FakeComputerProvider, FakeComputerRuntime } from './helpers/fakeComputer.ts';

// Code-level loop tests with a fake model and fake E2B transport. They are not
// proof that the cloud computer or Gemini work.

function makeManager() {
  return new ComputerManager({ provider: new FakeComputerProvider(new FakeComputerRuntime()) });
}

function baseParams(ai: ComputerModelClient, manager: ComputerManager) {
  const traces: ComputerTaskTrace[] = [];
  return {
    ai,
    modelName: 'test-model',
    ownerUid: 'user-a',
    manager,
    prompt: 'write and run a script',
    language: 'en' as const,
    maxSteps: 5,
    signal: new AbortController().signal,
    isCancelled: () => false,
    onTrace: (trace: ComputerTaskTrace) => traces.push(trace),
    onOutput: () => undefined,
    onSessionId: () => undefined,
    onStatusNote: () => undefined,
    traces,
  };
}

test('agent verifies a task only after a successful cloud command', async () => {
  const manager = makeManager();
  let turn = 0;
  const ai: ComputerModelClient = {
    interactions: {
      create: async () => {
        turn += 1;
        if (turn === 1) {
          return {
            steps: [
              { type: 'function_call', id: 'c1', name: 'computer_create_session', arguments: {} },
            ],
          };
        }
        if (turn === 2) {
          return {
            steps: [
              {
                type: 'function_call',
                id: 'c2',
                name: 'computer_run_command',
                arguments: { command: 'echo atlas-ok' },
              },
            ],
          };
        }
        return {
          steps: [{ type: 'message', id: 'm1' }],
          output_text: 'The command printed atlas-ok.',
        };
      },
    },
  };
  const params = baseParams(ai, manager);
  const result = await runComputerAgent(params);
  assert.equal(result.ok, true);
  assert.equal(result.verified, true);
  assert.equal(result.stepsUsed, 3);
  assert.ok(result.evidenceTraceIds?.length);
  assert.ok(params.traces.some((trace) => trace.tool === 'computer_run_command' && trace.verified));
});

test('agent does not verify a final answer without cloud evidence', async () => {
  const manager = makeManager();
  const ai: ComputerModelClient = {
    interactions: {
      create: async () => ({
        steps: [{ type: 'message', id: 'm1' }],
        output_text: 'All done, trust me.',
      }),
    },
  };
  const result = await runComputerAgent(baseParams(ai, manager));
  assert.equal(result.ok, true);
  assert.equal(result.verified, false);
  assert.match(String(result.error), /evidence/i);
});

test('agent stops at the step limit without claiming success', async () => {
  const manager = makeManager();
  const ai: ComputerModelClient = {
    interactions: {
      create: async () => ({
        steps: [
          { type: 'function_call', id: 'c1', name: 'computer_create_session', arguments: {} },
        ],
      }),
    },
  };
  const result = await runComputerAgent({ ...baseParams(ai, manager), maxSteps: 2 });
  assert.equal(result.ok, false);
  assert.equal(result.verified, false);
  assert.match(String(result.error), /Step limit/);
});

test('agent reports tool errors back to the model instead of inventing success', async () => {
  const manager = makeManager();
  let turn = 0;
  const ai: ComputerModelClient = {
    interactions: {
      create: async () => {
        turn += 1;
        if (turn === 1) {
          return {
            steps: [
              { type: 'function_call', id: 'c1', name: 'computer_create_session', arguments: {} },
            ],
          };
        }
        if (turn === 2) {
          return {
            steps: [
              {
                type: 'function_call',
                id: 'c2',
                name: 'computer_run_command',
                arguments: { command: 'rm -rf /home/user/data' },
              },
            ],
          };
        }
        return {
          steps: [{ type: 'message', id: 'm1' }],
          output_text: 'Blocked pending owner approval.',
        };
      },
    },
  };
  const params = baseParams(ai, manager);
  const result = await runComputerAgent(params);
  assert.equal(result.verified, false);
  assert.ok(
    params.traces.some(
      (trace) => trace.tool === 'computer_run_command' && trace.ok === false && !trace.verified
    )
  );
});
