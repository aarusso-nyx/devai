import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { AgentCliAttempt, AgentCliAttemptOptions } from '../../src/agent-cli/index.js';
import { runWorkerSession } from '../../src/agent-cli/worker-session.js';
import {
  HARNESS_LIMITS,
  SILENT_STRETCH_REMINDER,
  THINKING_DISPLAY_UPDATES_BETA,
  modelFeatures,
  observeWorkerTurn,
  silentStretchReminderDue,
  wantsThinkingUpdates,
} from '../../src/model-bridge/worker-harness.js';

/** ADR-MDL-0010 decision 2 (IA-004). */
function law(name: string): Record<string, unknown> {
  return JSON.parse(
    readFileSync(fileURLToPath(new URL(`../../../../law/policy/${name}`, import.meta.url)), 'utf8'),
  ) as Record<string, unknown>;
}
const campaign = law('campaign-execution.json') as {
  harness: { flags: { progress_updates: Record<string, unknown> } };
};
const registry = law('model-runtime-registry.json');

/** A claude segment: `tools` tool-only steps, then a text-only step. */
function claudeStream(tools: number, thinking: readonly string[] = []): string {
  const events: unknown[] = [];
  for (let index = 0; index < tools; index += 1) {
    events.push({
      type: 'assistant',
      message: {
        id: `m${String(index)}`,
        content: [
          ...(index < thinking.length ? [{ type: 'thinking', thinking: thinking[index] }] : []),
          { type: 'tool_use', id: `t${String(index)}`, name: 'Read', input: {} },
        ],
      },
    });
    events.push({ type: 'user', message: { content: [{ type: 'tool_result' }] } });
  }
  events.push({
    type: 'assistant',
    message: { id: 'final', content: [{ type: 'text', text: 'paused' }] },
  });
  events.push({
    type: 'result',
    subtype: 'success',
    is_error: false,
    stop_reason: 'end_turn',
    result: 'paused',
  });
  return events.map((event) => JSON.stringify(event)).join('\n');
}

function attempt(stdout: string): AgentCliAttempt {
  const reported = { value: 1, status: 'reported' as const };
  return {
    ok: true,
    output: {
      completed: true,
      final_text: null,
      usage: {
        usage_version: 2,
        counter_mode: 'per-attempt',
        input_tokens: reported,
        output_tokens: reported,
        cache_read_tokens: reported,
        cache_write_tokens: reported,
      },
      cost: { amount: null, currency: 'USD', source: 'unknown' },
      failure: null,
    },
    process: {
      exit_code: 0,
      signal: null,
      stdout,
      stderr: '',
      stdout_truncated: false,
      stderr_truncated: false,
      timed_out: false,
      spawn_error: null,
    },
  };
}

describe('progress-update policy', () => {
  it('mirrors campaign-execution.json and marks only registered models', () => {
    const flag = campaign.harness.flags.progress_updates;
    expect(flag['default']).toBe(false);
    expect(flag['beta']).toBe(THINKING_DISPLAY_UPDATES_BETA);
    expect(flag['silent_stretch_steps']).toBe(HARNESS_LIMITS.silent_stretch_steps);
    expect(flag['max_reminders_per_task']).toBe(HARNESS_LIMITS.max_reminders_per_task);
    const opus = modelFeatures(registry, 'anthropic-api', 'claude-opus-5-5');
    expect(opus?.thinking_display_updates).toBe(true);
    expect(modelFeatures(registry, 'anthropic-api', 'claude-opus-4-8')).toBeUndefined();
    expect(modelFeatures(registry, 'claude-cli', 'claude-opus-5-5')).toBeUndefined();
    const on = { completion_continuation: false, progress_updates: true };
    expect(wantsThinkingUpdates(on, opus)).toBe(true);
    expect(wantsThinkingUpdates({ ...on, progress_updates: false }, opus)).toBe(false);
    expect(wantsThinkingUpdates(on, undefined)).toBe(false);
  });
});

describe('progress observation', () => {
  it('collects non-empty progress blocks and the longest silent tool-only run', () => {
    const observation = observeWorkerTurn('claude-cli', claudeStream(6, ['first', '', 'third']));
    expect(observation.progress_updates).toEqual(['first', 'third']);
    // Steps 0 and 2 reported progress; steps 3 to 5 are the longest silent run.
    expect(observation.max_tool_only_streak).toBe(3);
    expect(observeWorkerTurn('claude-cli', claudeStream(6)).max_tool_only_streak).toBe(6);
  });

  it('owes no reminder when every tool step reports progress', () => {
    const steps = ['one', 'two', 'three', 'four', 'five'];
    const observation = observeWorkerTurn('claude-cli', claudeStream(5, steps));
    expect(observation.progress_updates).toEqual(steps);
    expect(observation.max_tool_only_streak).toBe(0);
    expect(silentStretchReminderDue(true, observation, 0)).toBe(false);
    expect(
      silentStretchReminderDue(true, observeWorkerTurn('claude-cli', claudeStream(5)), 0),
    ).toBe(true);
  });

  it('reads codex reasoning items as progress', () => {
    const stream = [
      { type: 'item.completed', item: { type: 'reasoning', text: 'looking at the tests' } },
      { type: 'item.completed', item: { type: 'command_execution' } },
      { type: 'item.completed', item: { type: 'agent_message', text: 'done' } },
      { type: 'turn.completed' },
    ]
      .map((event) => JSON.stringify(event))
      .join('\n');
    expect(observeWorkerTurn('codex-cli', stream)).toMatchObject({
      progress_updates: ['looking at the tests'],
      max_tool_only_streak: 0,
    });
    const silent = stream.replace(/^.*"reasoning".*\n/u, '');
    expect(observeWorkerTurn('codex-cli', silent).max_tool_only_streak).toBe(1);
  });
});

describe('runWorkerSession progress and reminders', () => {
  const run = (progress: boolean, stream: string) => {
    const calls: AgentCliAttemptOptions[] = [];
    const logged: [readonly string[], number][] = [];
    const session = runWorkerSession({
      invocation: { runtime: 'claude-cli', command: 'claude', args: [] },
      cwd: '/tmp/worktree',
      prompt: 'TASK',
      timeoutMs: 60_000,
      flags: { completion_continuation: true, progress_updates: progress },
      openItems: () => ['b.ts'],
      onProgress: (updates, segment) => logged.push([updates, segment]),
      runSegment: (call) => {
        calls.push(call);
        return Promise.resolve(attempt(stream));
      },
    });
    return { calls, logged, session };
  };

  it('logs progress per segment and sends at most two turn-scoped reminders', async () => {
    // Step 0 reports progress; steps 1 to 5 are a silent stretch of five.
    const { calls, logged, session } = run(true, claudeStream(6, ['working']));
    const result = await session;
    expect(result).toMatchObject({ continuations: 3, reminders: 2, stop: 'cap-reached' });
    expect(logged).toEqual([
      [['working'], 0],
      [['working'], 1],
      [['working'], 2],
      [['working'], 3],
    ]);
    const reminder = `[SYSTEM REMINDER]\n${SILENT_STRETCH_REMINDER}`;
    const counts = calls.map((call) => call.prompt.split(reminder).length - 1);
    expect(counts).toEqual([0, 1, 2, 2]);
    for (let index = 1; index < calls.length; index += 1) {
      expect(calls[index]?.prompt.startsWith(calls[index - 1]?.prompt ?? '')).toBe(true);
    }
  });

  it('sends no reminder below five tool-only steps, and nothing when the flag is off', async () => {
    const short = await run(true, claudeStream(5, ['working'])).session;
    expect(short.reminders).toBe(0);
    const off = run(false, claudeStream(9, ['working']));
    expect((await off.session).reminders).toBe(0);
    expect(off.logged).toEqual([]);
  });
});
