/**
 * The worker-harness decisions of ADR-MDL-0010. Everything here is pure; the attempt
 * driver (agent-cli/worker-session.ts) applies it. No decision here creates authority: a
 * continuation carries the task, role, worktree, sandbox and budget it was given.
 */

/** The flags of `campaign-execution.json` `harness.flags`; each defaults to off. */
export interface HarnessFlags {
  readonly completion_continuation: boolean;
  readonly progress_updates: boolean;
}

export const HARNESS_FLAGS_OFF: HarnessFlags = Object.freeze({
  completion_continuation: false,
  progress_updates: false,
});

/** Limits mirrored from `campaign-execution.json` `harness.flags`; a contract test pins them. */
export const HARNESS_LIMITS = Object.freeze({
  max_continuations_per_task: 3,
  silent_stretch_steps: 5,
  max_reminders_per_task: 2,
});

/** The beta that turns on `thinking.display: "updates"` (progress-update thinking blocks). */
export const THINKING_DISPLAY_UPDATES_BETA = 'thinking-display-updates-2026-08-18';

/** A worker states a blocker with a line that starts with this marker. */
export const BLOCKER_MARKER = 'BLOCKED:';

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

const FLAG_FIELDS: Readonly<Record<keyof HarnessFlags, readonly string[]>> = Object.freeze({
  completion_continuation: [
    'max_continuations_per_task',
    'trigger',
    'checklist',
    'stop_on',
    'authority',
  ],
  progress_updates: [
    'thinking_display',
    'beta',
    'applies_to',
    'silent_stretch_steps',
    'max_reminders_per_task',
    'reminder_scope',
  ],
});

/**
 * The harness section when it carries every field `campaign-execution-policy.schema.json`
 * requires, each flag with a boolean default and each campaign entry naming flags only by
 * boolean; otherwise undefined.
 */
function wellFormedHarness(policy: unknown): Record<string, unknown> | undefined {
  const harness = record(record(policy)?.['harness']);
  if (harness === undefined) return undefined;
  if (
    !['status', 'decision', 'flags', 'campaigns', 'campaign_override'].every(
      (key) => key in harness,
    )
  )
    return undefined;
  const flags = record(harness['flags']);
  const campaigns = record(harness['campaigns']);
  if (flags === undefined || campaigns === undefined) return undefined;
  for (const [name, fields] of Object.entries(FLAG_FIELDS)) {
    const flag = record(flags[name]);
    if (typeof flag?.['default'] !== 'boolean' || !fields.every((field) => field in flag))
      return undefined;
  }
  for (const entry of Object.values(campaigns)) {
    const overrides = record(entry);
    if (
      overrides === undefined ||
      !Object.entries(overrides).every(
        ([name, value]) => name in FLAG_FIELDS && typeof value === 'boolean',
      )
    )
      return undefined;
  }
  return harness;
}

/**
 * The harness flags in force for a campaign: each flag's policy default, overridden by
 * the campaign's own entry under `harness.campaigns`. A policy without a harness section,
 * or a malformed one, leaves every flag off; no override applies to a malformed section.
 */
export function harnessFlags(policy: unknown, campaignId?: string): HarnessFlags {
  const harness = wellFormedHarness(policy);
  if (harness === undefined) return HARNESS_FLAGS_OFF;
  const flags = record(harness['flags']) ?? {};
  const campaign =
    campaignId === undefined ? undefined : record(record(harness['campaigns'])?.[campaignId]);
  const resolve = (name: keyof HarnessFlags): boolean => {
    const override = campaign?.[name];
    if (typeof override === 'boolean') return override;
    return record(flags[name])?.['default'] === true;
  };
  return Object.freeze({
    completion_continuation: resolve('completion_continuation'),
    progress_updates: resolve('progress_updates'),
  });
}

/** One `model_features` entry of `model-runtime-registry.json`. */
export interface ModelFeatures {
  readonly model: string;
  readonly thinking_display_updates: boolean;
  readonly refusal_fallback?: string;
}

/** The features the registry declares for an exact model id of one runtime, if any. */
export function modelFeatures(
  registry: unknown,
  runtimeId: string,
  model: string,
): ModelFeatures | undefined {
  const runtimes = record(registry)?.['runtimes'];
  if (!Array.isArray(runtimes)) return undefined;
  const runtime = runtimes.map(record).find((entry) => entry?.['id'] === runtimeId);
  const features = runtime?.['model_features'];
  if (!Array.isArray(features)) return undefined;
  const entry = features.map(record).find((item) => item?.['model'] === model);
  if (entry === undefined) return undefined;
  const fallback = entry['refusal_fallback'];
  return {
    model,
    thinking_display_updates: entry['thinking_display_updates'] === true,
    ...(typeof fallback === 'string' && fallback.length > 0 && { refusal_fallback: fallback }),
  };
}

/**
 * Whether a provider-API call asks for `thinking.display: "updates"`: the progress_updates
 * flag is on and the registry marks the model as supporting it (decision 2).
 */
export function wantsThinkingUpdates(
  flags: HarnessFlags,
  features: ModelFeatures | undefined,
): boolean {
  return flags.progress_updates && features?.thinking_display_updates === true;
}

/** The ADR-MDL-0010 options of a Claude API model bridge (`ModelBridgeOptions`). */
export interface ClaudeApiHarnessOptions {
  readonly thinking_display?: 'updates';
  readonly refusal_fallback_model?: string;
}

/**
 * The bridge options a Claude API call takes from policy: display updates when the
 * campaign's progress_updates flag is on and the registry marks the model (decision 2),
 * and the registered refusal fallback (decision 6). With no campaign, the policy defaults.
 */
export function claudeApiHarnessOptions(
  policy: unknown,
  registry: unknown,
  model: string,
  campaignId?: string,
): ClaudeApiHarnessOptions {
  const features = modelFeatures(registry, 'anthropic-api', model);
  return {
    ...(wantsThinkingUpdates(harnessFlags(policy, campaignId), features) && {
      thinking_display: 'updates' as const,
    }),
    ...(features?.refusal_fallback !== undefined && {
      refusal_fallback_model: features.refusal_fallback,
    }),
  };
}

/** The one refusal category that is reported, never rerouted to another model. */
export const UNROUTED_REFUSAL_CATEGORY = 'reasoning_extraction';

/** Where a refused call goes: the registered fallback once, or a report. */
export type RefusalRoute =
  | { readonly kind: 'fallback'; readonly model: string; readonly category: string | null }
  | {
      readonly kind: 'report';
      readonly category: string | null;
      readonly reason:
        'reasoning-extraction' | 'no-registered-fallback' | 'fallback-family-mismatch';
    };

/** The family of an exact model id: its first `-` segment (`claude-opus-5-5` → `claude`). */
function modelFamily(model: string): string {
  return model.split('-', 1)[0] ?? model;
}

/**
 * Route a refusal (decision 6): `reasoning_extraction` is reported, not retried; any
 * other category goes once to the fallback the registry names for the refused model.
 * A fallback of another family is reported, never sent through the refused model's
 * provider client.
 */
export function refusalRoute(
  category: string | null,
  fallback: string | undefined,
  refusedModel: string,
): RefusalRoute {
  if (category === UNROUTED_REFUSAL_CATEGORY) {
    return { kind: 'report', category, reason: 'reasoning-extraction' };
  }
  if (fallback === undefined || fallback === refusedModel) {
    return { kind: 'report', category, reason: 'no-registered-fallback' };
  }
  if (modelFamily(fallback) !== modelFamily(refusedModel)) {
    return { kind: 'report', category, reason: 'fallback-family-mismatch' };
  }
  return { kind: 'fallback', model: fallback, category };
}

/** What one segment of a worker's host-CLI stream shows at its end. */
export interface WorkerTurnObservation {
  /** `end_turn`, `tool_use`, `max_tokens`, `refusal`, ...; null when no terminal event. */
  readonly stop_reason: string | null;
  /** The last model step carried text and no tool request. */
  readonly text_only: boolean;
  readonly final_text: string | null;
  readonly refusal_category: string | null;
  /** The host denied a permission: the work needs a protected approval. */
  readonly permission_denied: boolean;
  /** Non-empty progress-update thinking (Claude) or reasoning summaries (Codex), in order. */
  readonly progress_updates: readonly string[];
  /** The longest run of consecutive steps that requested tools, said nothing and reported no progress. */
  readonly max_tool_only_streak: number;
}

function streamEvents(stdout: string): Record<string, unknown>[] {
  const events: Record<string, unknown>[] = [];
  for (const line of stdout.split('\n')) {
    if (line.trim().length === 0) continue;
    try {
      const event = record(JSON.parse(line));
      if (event !== undefined) events.push(event);
    } catch {
      // A malformed line is the attempt parser's failure, not an observation.
    }
  }
  return events;
}

interface Step {
  id?: unknown;
  text: string;
  tools: boolean;
  /** The step carried a non-empty progress update; such a step is not silent. */
  progress: boolean;
}

function streak(steps: readonly Step[]): number {
  let longest = 0;
  let current = 0;
  for (const step of steps) {
    current = step.tools && !step.progress && step.text.trim().length === 0 ? current + 1 : 0;
    longest = Math.max(longest, current);
  }
  return longest;
}

function category(value: unknown): string | null {
  const details = record(value);
  return typeof details?.['category'] === 'string' ? details['category'] : null;
}

function observeClaude(events: readonly Record<string, unknown>[]): WorkerTurnObservation {
  // One model message may arrive as several stream events sharing its id.
  const steps: Step[] = [];
  const progress: string[] = [];
  let refusal: string | null = null;
  for (const event of events) {
    if (event['type'] !== 'assistant') continue;
    const message = record(event['message']);
    const content = Array.isArray(message?.['content']) ? (message['content'] as unknown[]) : [];
    const id = message?.['id'];
    let step = steps.at(-1);
    if (step === undefined || id === undefined || step.id !== id) {
      step = { id, text: '', tools: false, progress: false };
      steps.push(step);
    }
    for (const raw of content) {
      const block = record(raw);
      if (block?.['type'] === 'text' && typeof block['text'] === 'string')
        step.text += block['text'];
      if (block?.['type'] === 'tool_use' || block?.['type'] === 'server_tool_use')
        step.tools = true;
      if (
        block?.['type'] === 'thinking' &&
        typeof block['thinking'] === 'string' &&
        block['thinking'].trim().length > 0
      ) {
        progress.push(block['thinking']);
        step.progress = true;
      }
    }
    refusal = category(message?.['stop_details']) ?? refusal;
  }
  const result = events.filter((event) => event['type'] === 'result').at(-1);
  const denials = result?.['permission_denials'];
  const last = steps.at(-1);
  return {
    stop_reason: typeof result?.['stop_reason'] === 'string' ? result['stop_reason'] : null,
    text_only: last !== undefined && !last.tools && last.text.trim().length > 0,
    final_text: typeof result?.['result'] === 'string' ? result['result'] : (last?.text ?? null),
    refusal_category: category(result?.['stop_details']) ?? refusal,
    permission_denied: Array.isArray(denials) && denials.length > 0,
    progress_updates: progress,
    max_tool_only_streak: streak(steps),
  };
}

function observeCodex(events: readonly Record<string, unknown>[]): WorkerTurnObservation {
  const steps: Step[] = [];
  const progress: string[] = [];
  // A reasoning summary is its own item; it counts as progress for the step it precedes.
  let reported = false;
  for (const event of events) {
    if (event['type'] !== 'item.completed') continue;
    const item = record(event['item']);
    if (item?.['type'] === 'reasoning') {
      if (typeof item['text'] === 'string' && item['text'].trim().length > 0) {
        progress.push(item['text']);
        reported = true;
      }
      continue;
    }
    const message = item?.['type'] === 'agent_message';
    steps.push({
      text: message && typeof item['text'] === 'string' ? item['text'] : '',
      tools: !message,
      progress: reported,
    });
    reported = false;
  }
  const failed = events.some(
    (event) => event['type'] === 'turn.failed' || event['type'] === 'error',
  );
  const completed = events.some((event) => event['type'] === 'turn.completed');
  const last = steps.at(-1);
  return {
    // Codex reports no stop reason; a completed turn is its natural end.
    stop_reason: failed ? 'error' : completed ? 'end_turn' : null,
    text_only: last !== undefined && !last.tools && last.text.trim().length > 0,
    final_text: last !== undefined && !last.tools ? last.text : null,
    refusal_category: null,
    permission_denied: false,
    progress_updates: progress,
    max_tool_only_streak: streak(steps),
  };
}

/** Observe one host-CLI segment's stdout (claude stream-json or codex --json). */
export function observeWorkerTurn(
  runtime: 'claude-cli' | 'codex-cli',
  stdout: string,
): WorkerTurnObservation {
  const events = streamEvents(stdout);
  return runtime === 'claude-cli' ? observeClaude(events) : observeCodex(events);
}

/**
 * The open checklist items of a task record: entries of `intent_diff.planned_files` the
 * attempt has not changed (an entry ending `/` is open until a path under it changes).
 * Read from the record and the worktree diff only, never from the worker's prose.
 */
export function openChecklistItems(
  task: { readonly intent_diff?: { readonly planned_files?: readonly string[] } },
  changed: readonly string[],
): string[] {
  const planned = task.intent_diff?.planned_files ?? [];
  return planned.filter((entry) =>
    entry.endsWith('/')
      ? !changed.some((path) => path.startsWith(entry))
      : !changed.includes(entry),
  );
}

/** Whether the worker stated a blocker: a line of its final text starts with `BLOCKED:`. */
export function statedBlocker(text: string | null): boolean {
  return (text ?? '').split('\n').some((line) => line.trimStart().startsWith(BLOCKER_MARKER));
}

export type ContinuationStop =
  | 'flag-off'
  | 'cap-reached'
  | 'not-end-turn'
  | 'not-text-only'
  | 'stated-blocker'
  | 'protected-approval'
  | 'refusal'
  | 'checklist-complete'
  | 'budget-exhausted';

export type ContinuationDecision =
  | { readonly continue: true; readonly open_items: readonly string[] }
  | { readonly continue: false; readonly reason: ContinuationStop };

/** Decide whether a finished segment continues (ADR-MDL-0010 decision 1). */
export function decideContinuation(input: {
  readonly enabled: boolean;
  readonly observation: WorkerTurnObservation;
  readonly open_items: readonly string[];
  readonly continuations_used: number;
  readonly remaining_ms?: number;
}): ContinuationDecision {
  const { observation } = input;
  const stop = (reason: ContinuationStop): ContinuationDecision => ({ continue: false, reason });
  if (!input.enabled) return stop('flag-off');
  // A refusal, a denied permission or a stated blocker is never talked past.
  if (observation.stop_reason === 'refusal' || observation.refusal_category !== null)
    return stop('refusal');
  if (observation.permission_denied) return stop('protected-approval');
  if (statedBlocker(observation.final_text)) return stop('stated-blocker');
  if (observation.stop_reason !== 'end_turn') return stop('not-end-turn');
  if (!observation.text_only) return stop('not-text-only');
  if (input.open_items.length === 0) return stop('checklist-complete');
  if (input.continuations_used >= HARNESS_LIMITS.max_continuations_per_task)
    return stop('cap-reached');
  if (input.remaining_ms !== undefined && input.remaining_ms <= 0) return stop('budget-exhausted');
  return { continue: true, open_items: [...input.open_items] };
}

/**
 * `elapsed Ns / budget Ms`, both in whole seconds (decision 4). The budget is the attempt
 * wall clock round dispatch enforces from the Owner activation's budgets; no new store.
 */
export function timeSignalLine(elapsedMs: number, budgetMs: number): string {
  const seconds = (ms: number) => String(Math.max(0, Math.floor(ms / 1000)));
  return `elapsed ${seconds(elapsedMs)}s / budget ${seconds(budgetMs)}s`;
}

/** A tool result or continuation message with the time signal as its last line. */
export function withTimeSignal(text: string, elapsedMs: number, budgetMs: number): string {
  return `${text}\n${timeSignalLine(elapsedMs, budgetMs)}`;
}

/** The user message that continues a task with its open checklist items. */
export function continuationMessage(openItems: readonly string[]): string {
  return [
    'The task is not complete. These planned files from the task record are not changed yet:',
    ...openItems.map((item) => `- ${item}`),
    'Continue the task within its declared boundary. If a planned file needs no change, say why.',
    `If you cannot continue, reply with a line starting \`${BLOCKER_MARKER}\` and the reason.`,
    'This message grants no new authority.',
  ].join('\n');
}

/** The turn-scoped reminder after a silent stretch of tool-only steps. */
export const SILENT_STRETCH_REMINDER =
  'You have run several tool calls without a word of progress. Say briefly what you have done and what comes next, then continue.';

/** Whether a silent-stretch reminder is due (decision 2): at most two per task. */
export function silentStretchReminderDue(
  enabled: boolean,
  observation: WorkerTurnObservation,
  remindersIssued: number,
): boolean {
  return (
    enabled &&
    observation.max_tool_only_streak >= HARNESS_LIMITS.silent_stretch_steps &&
    remindersIssued < HARNESS_LIMITS.max_reminders_per_task
  );
}
