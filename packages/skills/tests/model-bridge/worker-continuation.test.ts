import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentCliAttempt, AgentCliAttemptOptions } from '../../src/agent-cli/index.js';
import { runWorkerSession } from '../../src/agent-cli/worker-session.js';
import type { HarnessHistory } from '../../src/model-bridge/history.js';
import {
  HARNESS_FLAGS_OFF,
  HARNESS_LIMITS,
  decideContinuation,
  harnessFlags,
  observeWorkerTurn,
  openChecklistItems,
  type WorkerTurnObservation,
} from '../../src/model-bridge/worker-harness.js';

// Off by default; a test turns it on to make the session's next history drop its first
// turn, which only the session's own pre-spawn guard can catch.
const tamper = vi.hoisted(() => ({ on: false }));
vi.mock('../../src/model-bridge/history.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/model-bridge/history.js')>();
  return {
    ...actual,
    appendHistory: (history: HarnessHistory, ...messages: HarnessHistory['messages']) => {
      const next = actual.appendHistory(history, ...messages);
      return tamper.on ? { ...next, messages: next.messages.slice(1) } : next;
    },
  };
});

/** ADR-MDL-0010 decision 1 (IA-001, IA-002, IA-003). */
const policy = JSON.parse(
  readFileSync(
    fileURLToPath(new URL('../../../../law/policy/campaign-execution.json', import.meta.url)),
    'utf8',
  ),
) as { harness: { flags: Record<string, Record<string, unknown>> } };

const ON = { completion_continuation: true, progress_updates: false };

function claudeStream(options: {
  readonly text?: string;
  readonly tools?: boolean;
  readonly stop?: string;
  readonly denials?: unknown[];
  readonly category?: string;
}): string {
  const content: unknown[] = [];
  if (options.tools === true) content.push({ type: 'tool_use', id: 't1', name: 'Edit', input: {} });
  if (options.text !== undefined) content.push({ type: 'text', text: options.text });
  return [
    { type: 'system', subtype: 'init' },
    { type: 'assistant', message: { id: 'm1', content } },
    {
      type: 'result',
      subtype: 'success',
      is_error: false,
      stop_reason: options.stop ?? 'end_turn',
      result: options.text ?? '',
      permission_denials: options.denials ?? [],
      ...(options.category !== undefined && { stop_details: { category: options.category } }),
    },
  ]
    .map((event) => JSON.stringify(event))
    .join('\n');
}

function attempt(stdout: string, ok = true): AgentCliAttempt {
  return {
    ok,
    output: {
      completed: ok,
      final_text: null,
      usage: {
        usage_version: 2,
        counter_mode: 'per-attempt',
        input_tokens: { value: 1, status: 'reported' },
        output_tokens: { value: 1, status: 'reported' },
        cache_read_tokens: { value: 0, status: 'reported' },
        cache_write_tokens: { value: 0, status: 'reported' },
      },
      cost: { amount: null, currency: 'USD', source: 'unknown' },
      failure: ok ? null : 'AGENT_CLI_REPORTED_FAILURE',
    },
    process: {
      exit_code: ok ? 0 : 1,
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

const INVOCATION = { runtime: 'claude-cli' as const, command: 'claude', args: ['--print'] };

function fakeProvider(replies: readonly string[]) {
  const calls: AgentCliAttemptOptions[] = [];
  return {
    calls,
    runSegment: (options: AgentCliAttemptOptions): Promise<AgentCliAttempt> => {
      calls.push(options);
      options.onSpawned?.(1000 + calls.length);
      const reply = replies[Math.min(calls.length - 1, replies.length - 1)] ?? '';
      return Promise.resolve(attempt(reply));
    },
  };
}

describe('harness flags', () => {
  it('default to off in campaign-execution.json and its limits match the code mirror', () => {
    expect(harnessFlags(policy)).toEqual(HARNESS_FLAGS_OFF);
    expect(harnessFlags(policy, 'CMP-9999')).toEqual(HARNESS_FLAGS_OFF);
    expect(policy.harness.flags['completion_continuation']?.['max_continuations_per_task']).toBe(
      HARNESS_LIMITS.max_continuations_per_task,
    );
  });

  it('turn on only for a campaign that names them, and never from a malformed policy', () => {
    const turned = structuredClone(policy) as unknown as {
      harness: { campaigns: Record<string, unknown> };
    };
    turned.harness.campaigns['CMP-0042'] = { completion_continuation: true };
    expect(harnessFlags(turned, 'CMP-0042')).toEqual({
      completion_continuation: true,
      progress_updates: false,
    });
    expect(harnessFlags(turned, 'CMP-0043')).toEqual(HARNESS_FLAGS_OFF);
    expect(harnessFlags({}, 'CMP-0042')).toEqual(HARNESS_FLAGS_OFF);
    expect(harnessFlags({ harness: { flags: 'on' } })).toEqual(HARNESS_FLAGS_OFF);
  });

  it('apply no campaign override to a harness section missing its required fields', () => {
    const malformed = {
      harness: { flags: {}, campaigns: { 'CMP-0042': { completion_continuation: true } } },
    };
    expect(harnessFlags(malformed, 'CMP-0042')).toEqual(HARNESS_FLAGS_OFF);
    const turned = structuredClone(policy) as unknown as {
      harness: {
        flags: Record<string, Record<string, unknown>>;
        campaigns: Record<string, unknown>;
      };
    };
    turned.harness.campaigns['CMP-0042'] = { completion_continuation: true };
    const missingFlagField = structuredClone(turned);
    delete missingFlagField.harness.flags['progress_updates']?.['beta'];
    expect(harnessFlags(missingFlagField, 'CMP-0042')).toEqual(HARNESS_FLAGS_OFF);
    const stringDefault = structuredClone(turned);
    stringDefault.harness.flags['progress_updates'] = {
      ...stringDefault.harness.flags['progress_updates'],
      default: 'true',
    };
    expect(harnessFlags(stringDefault, 'CMP-0042')).toEqual(HARNESS_FLAGS_OFF);
    const unknownOverride = structuredClone(turned);
    unknownOverride.harness.campaigns['CMP-0042'] = { completion_continuation: true, x: true };
    expect(harnessFlags(unknownOverride, 'CMP-0042')).toEqual(HARNESS_FLAGS_OFF);
  });
});

describe('turn observation and checklist', () => {
  it('reads a text-only end_turn, tool requests, denials and refusals from claude', () => {
    expect(observeWorkerTurn('claude-cli', claudeStream({ text: 'done' }))).toMatchObject({
      stop_reason: 'end_turn',
      text_only: true,
      final_text: 'done',
      permission_denied: false,
      refusal_category: null,
    });
    expect(
      observeWorkerTurn('claude-cli', claudeStream({ text: 'x', tools: true })).text_only,
    ).toBe(false);
    expect(
      observeWorkerTurn('claude-cli', claudeStream({ text: 'x', denials: [{ tool: 'Bash' }] }))
        .permission_denied,
    ).toBe(true);
    expect(
      observeWorkerTurn('claude-cli', claudeStream({ stop: 'refusal', category: 'cyber' })),
    ).toMatchObject({ stop_reason: 'refusal', refusal_category: 'cyber' });
  });

  it('reads codex: a completed turn ending with an agent message is a text-only end', () => {
    const stream = [
      { type: 'item.completed', item: { type: 'command_execution', command: 'ls' } },
      { type: 'item.completed', item: { type: 'agent_message', text: 'summary' } },
      { type: 'turn.completed', usage: {} },
    ]
      .map((event) => JSON.stringify(event))
      .join('\n');
    expect(observeWorkerTurn('codex-cli', stream)).toMatchObject({
      stop_reason: 'end_turn',
      text_only: true,
      final_text: 'summary',
    });
  });

  it('takes open items from the task record and the diff only', () => {
    const task = { intent_diff: { planned_files: ['a.ts', 'dir/', 'b.ts'] } };
    expect(openChecklistItems(task, ['a.ts'])).toEqual(['dir/', 'b.ts']);
    expect(openChecklistItems(task, ['a.ts', 'dir/x.ts', 'b.ts'])).toEqual([]);
    expect(openChecklistItems({}, [])).toEqual([]);
  });
});

describe('continuation decision', () => {
  const base: WorkerTurnObservation = {
    stop_reason: 'end_turn',
    text_only: true,
    final_text: 'I stopped here.',
    refusal_category: null,
    permission_denied: false,
    progress_updates: [],
    max_tool_only_streak: 0,
  };
  const decide = (observation: Partial<WorkerTurnObservation>, extra = {}) =>
    decideContinuation({
      enabled: true,
      observation: { ...base, ...observation },
      open_items: ['b.ts'],
      continuations_used: 0,
      ...extra,
    });

  it('continues a text-only end_turn with open items', () => {
    expect(decide({})).toEqual({ continue: true, open_items: ['b.ts'] });
  });

  it.each<[string, Partial<WorkerTurnObservation>, Record<string, unknown>, string]>([
    ['the flag is off', {}, { enabled: false }, 'flag-off'],
    [
      'the worker states a blocker',
      { final_text: 'x\nBLOCKED: need Owner input' },
      {},
      'stated-blocker',
    ],
    ['a permission was denied', { permission_denied: true }, {}, 'protected-approval'],
    ['the turn was refused', { stop_reason: 'refusal' }, {}, 'refusal'],
    ['the turn stopped for a tool', { stop_reason: 'tool_use' }, {}, 'not-end-turn'],
    ['the turn was truncated', { stop_reason: 'max_tokens' }, {}, 'not-end-turn'],
    ['the last step requested a tool', { text_only: false }, {}, 'not-text-only'],
    ['the checklist is complete', {}, { open_items: [] }, 'checklist-complete'],
    ['three continuations ran', {}, { continuations_used: 3 }, 'cap-reached'],
    ['the budget is spent', {}, { remaining_ms: 0 }, 'budget-exhausted'],
  ])('stops when %s', (_name, observation, extra, reason) => {
    expect(decide(observation, extra)).toEqual({ continue: false, reason });
  });
});

describe('runWorkerSession', () => {
  afterEach(() => {
    tamper.on = false;
  });
  const options = (runSegment: ReturnType<typeof fakeProvider>['runSegment']) => ({
    invocation: INVOCATION,
    cwd: '/tmp/worktree',
    prompt: 'TASK PROMPT',
    timeoutMs: 60_000,
    runSegment,
    openItems: () => ['b.ts'],
  });

  it('runs one segment when the flag is off, whatever the checklist says', async () => {
    const provider = fakeProvider([claudeStream({ text: 'stopping early' })]);
    const session = await runWorkerSession({
      ...options(provider.runSegment),
      flags: HARNESS_FLAGS_OFF,
    });
    expect(provider.calls).toHaveLength(1);
    expect(session).toMatchObject({ continuations: 0, stop: 'flag-off' });
  });

  it('refuses a non-prefix history before the next segment is spawned', async () => {
    const provider = fakeProvider([claudeStream({ text: 'partial' })]);
    tamper.on = true;
    await expect(runWorkerSession({ ...options(provider.runSegment), flags: ON })).rejects.toThrow(
      'MODEL_BRIDGE_HISTORY_NOT_APPEND_ONLY',
    );
    expect(provider.calls).toHaveLength(1);
  });

  it('continues at most three times, each prompt a prefix extension of the previous call', async () => {
    const provider = fakeProvider([claudeStream({ text: 'partial' })]);
    const spawned: [number, number][] = [];
    const session = await runWorkerSession({
      ...options(provider.runSegment),
      flags: ON,
      onSpawned: (pid, segment) => spawned.push([pid, segment]),
    });
    expect(provider.calls).toHaveLength(1 + HARNESS_LIMITS.max_continuations_per_task);
    expect(session).toMatchObject({ continuations: 3, stop: 'cap-reached' });
    const prompts = provider.calls.map((call) => call.prompt);
    expect(prompts[0]).toBe('TASK PROMPT');
    for (let index = 1; index < prompts.length; index += 1) {
      const previous = prompts[index - 1] ?? '';
      expect(prompts[index]?.startsWith(previous)).toBe(true);
      expect(prompts[index]?.length).toBeGreaterThan(previous.length);
    }
    expect(prompts[1]).toContain('- b.ts');
    expect(prompts[1]).toContain('grants no new authority');
    expect(session.prompts).toEqual(prompts);
    expect(spawned.map(([, segment]) => segment)).toEqual([0, 1, 2, 3]);
    // A continuation never changes what runs or where.
    for (const call of provider.calls) {
      expect(call.invocation).toBe(INVOCATION);
      expect(call.cwd).toBe('/tmp/worktree');
    }
  });

  it('stops once the checklist closes, and on a stated blocker', async () => {
    let open = ['b.ts'];
    const closing = fakeProvider([claudeStream({ text: 'partial' })]);
    const closed = await runWorkerSession({
      ...options(closing.runSegment),
      flags: ON,
      openItems: () => {
        const items = open;
        open = [];
        return items;
      },
    });
    expect(closed).toMatchObject({ continuations: 1, stop: 'checklist-complete' });

    const blocked = fakeProvider([claudeStream({ text: 'BLOCKED: needs the Architect' })]);
    expect(await runWorkerSession({ ...options(blocked.runSegment), flags: ON })).toMatchObject({
      continuations: 0,
      stop: 'stated-blocker',
    });
  });

  it('stops on a failed segment and never continues past it', async () => {
    const calls: AgentCliAttemptOptions[] = [];
    const session = await runWorkerSession({
      ...options((call) => {
        calls.push(call);
        return Promise.resolve(attempt(claudeStream({ text: 'x' }), false));
      }),
      flags: ON,
    });
    expect(calls).toHaveLength(1);
    expect(session.stop).toBe('segment-failed');
  });

  it('gives each segment only the wall clock left of the one attempt budget', async () => {
    let clock = 0;
    const provider = fakeProvider([claudeStream({ text: 'partial' })]);
    const timed = {
      ...options((call: AgentCliAttemptOptions) => {
        clock += 25_000;
        return provider.runSegment(call);
      }),
      flags: ON,
      now: () => clock,
    };
    const session = await runWorkerSession(timed);
    expect(provider.calls.map((call) => call.timeoutMs)).toEqual([60_000, 35_000, 10_000]);
    expect(session.stop).toBe('budget-exhausted');
  });
});
