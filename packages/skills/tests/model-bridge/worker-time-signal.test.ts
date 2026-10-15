import { describe, expect, it } from 'vitest';
import type { AgentCliAttempt, AgentCliAttemptOptions } from '../../src/agent-cli/index.js';
import { runWorkerSession } from '../../src/agent-cli/worker-session.js';
import { timeSignalLine, withTimeSignal } from '../../src/model-bridge/worker-harness.js';

/** ADR-MDL-0010 decision 4 (IA-005). */
describe('time signal', () => {
  it('reads elapsed Ns / budget Ms in whole seconds and never negative', () => {
    expect(timeSignalLine(0, 3_600_000)).toBe('elapsed 0s / budget 3600s');
    expect(timeSignalLine(61_999, 120_000)).toBe('elapsed 61s / budget 120s');
    expect(timeSignalLine(-5, 1_000)).toBe('elapsed 0s / budget 1s');
    expect(withTimeSignal('tool output', 2_000, 10_000)).toBe(
      'tool output\nelapsed 2s / budget 10s',
    );
  });

  it('ends every continuation message with the elapsed time against the attempt budget', async () => {
    let clock = 0;
    const stream = [
      { type: 'assistant', message: { id: 'm', content: [{ type: 'text', text: 'paused' }] } },
      {
        type: 'result',
        subtype: 'success',
        is_error: false,
        stop_reason: 'end_turn',
        result: 'paused',
      },
    ]
      .map((event) => JSON.stringify(event))
      .join('\n');
    const calls: AgentCliAttemptOptions[] = [];
    await runWorkerSession({
      invocation: { runtime: 'claude-cli', command: 'claude', args: [] },
      cwd: '/tmp/worktree',
      prompt: 'TASK',
      timeoutMs: 600_000,
      flags: { completion_continuation: true, progress_updates: false },
      openItems: () => ['b.ts'],
      now: () => clock,
      runSegment: (call) => {
        calls.push(call);
        clock += 30_000;
        return Promise.resolve({
          ok: true,
          output: { completed: true } as AgentCliAttempt['output'],
          process: { exit_code: 0, stdout: stream } as AgentCliAttempt['process'],
        });
      },
    });
    expect(calls).toHaveLength(4);
    expect(calls.slice(1).map((call) => call.prompt.split('\n').at(-1))).toEqual([
      'elapsed 30s / budget 600s',
      'elapsed 60s / budget 600s',
      'elapsed 90s / budget 600s',
    ]);
    expect(calls[0]?.prompt).toBe('TASK');
  });
});
