import {
  appendHistory,
  assertAppendOnly,
  renderHistoryPrompt,
  startHistory,
} from '../model-bridge/history.js';
import {
  SILENT_STRETCH_REMINDER,
  continuationMessage,
  decideContinuation,
  observeWorkerTurn,
  silentStretchReminderDue,
  withTimeSignal,
  type ContinuationStop,
  type HarnessFlags,
} from '../model-bridge/worker-harness.js';
import { runAgentCliAttempt, type AgentCliAttempt, type AgentCliAttemptOptions } from './index.js';

export interface WorkerSessionOptions extends Omit<AgentCliAttemptOptions, 'prompt' | 'onSpawned'> {
  /** The composed task prompt: the first user message, sent verbatim. */
  readonly prompt: string;
  /** The campaign's harness flags (`harnessFlags`); every flag off runs one segment. */
  readonly flags: HarnessFlags;
  /**
   * The task's open checklist items after a segment (`openChecklistItems` over the task
   * record and the worktree diff). Called only when continuation is on.
   */
  readonly openItems: () => readonly string[];
  /**
   * The task log for progress-update blocks: called once per segment that reported any,
   * when the progress_updates flag is on.
   */
  readonly onProgress?: (updates: readonly string[], segment: number) => void;
  /** Called with each segment's pid before it is awaited. */
  readonly onSpawned?: (pid: number, segment: number) => void;
  /** Runs one segment; tests substitute a fake provider. */
  readonly runSegment?: (options: AgentCliAttemptOptions) => Promise<AgentCliAttempt>;
  readonly now?: () => number;
}

export interface WorkerSession {
  readonly segments: readonly AgentCliAttempt[];
  /** The prompt each segment received; each is a prefix extension of the one before. */
  readonly prompts: readonly string[];
  readonly continuations: number;
  /** Silent-stretch reminders sent; at most two. */
  readonly reminders: number;
  readonly stop: ContinuationStop | 'segment-failed';
}

/**
 * Run a worker as one or more session-less host-CLI segments in the same worktree
 * (ADR-MDL-0010 decision 1). A segment that ends with a text-only `end_turn` while the
 * task still has open checklist items continues: the next segment receives the previous
 * prompt, the worker's reply and the open items, appended and never edited. At most
 * three continuations run, within the attempt's one wall-clock budget, each message
 * ending with the `elapsed Ns / budget Ms` time signal (decision 4); a refusal, a
 * permission denial or a stated blocker ends the session. A continuation carries the
 * same invocation, worktree and sandbox: it creates no authority and is not a retry.
 */
export async function runWorkerSession(options: WorkerSessionOptions): Promise<WorkerSession> {
  const {
    flags,
    openItems,
    onSpawned,
    onProgress,
    runSegment,
    now: clock,
    prompt: first,
    ...attempt
  } = options;
  const run = runSegment ?? runAgentCliAttempt;
  const now = clock ?? Date.now;
  const started = now();
  const remaining = (): number => options.timeoutMs - (now() - started);
  let history = startHistory('', [], first);
  const segments: AgentCliAttempt[] = [];
  const prompts: string[] = [];
  let continuations = 0;
  let reminders = 0;
  for (;;) {
    const prompt = renderHistoryPrompt(history);
    prompts.push(prompt);
    const index = segments.length;
    const segment = await run({
      ...attempt,
      prompt,
      timeoutMs: Math.max(1, remaining()),
      ...(onSpawned !== undefined && { onSpawned: (pid: number) => onSpawned(pid, index) }),
    });
    segments.push(segment);
    const done = (stop: WorkerSession['stop']): WorkerSession => ({
      segments,
      prompts,
      continuations,
      reminders,
      stop,
    });
    if (!segment.ok) return done('segment-failed');
    const observation = observeWorkerTurn(attempt.invocation.runtime, segment.process.stdout);
    if (flags.progress_updates && observation.progress_updates.length > 0)
      onProgress?.(observation.progress_updates, index);
    const decision = decideContinuation({
      enabled: flags.completion_continuation,
      observation,
      open_items: flags.completion_continuation ? openItems() : [],
      continuations_used: continuations,
      remaining_ms: remaining(),
    });
    if (!decision.continue) return done(decision.reason);
    // A session-less host CLI can only be reminded when the next segment starts; the
    // reminder is turn-scoped and stays in the history, never deleted (decision 3).
    const remind = silentStretchReminderDue(flags.progress_updates, observation, reminders);
    const next = appendHistory(
      history,
      { role: 'assistant', content: observation.final_text ?? '' },
      ...(remind
        ? [{ role: 'system' as const, content: SILENT_STRETCH_REMINDER, scope: 'turn' as const }]
        : []),
      {
        role: 'user',
        content: withTimeSignal(
          continuationMessage(decision.open_items),
          now() - started,
          options.timeoutMs,
        ),
      },
    );
    assertAppendOnly(history, next);
    history = next;
    continuations += 1;
    if (remind) reminders += 1;
  }
}
