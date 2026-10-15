import {
  appendHistory,
  assertAppendOnly,
  renderHistoryPrompt,
  startHistory,
} from '../model-bridge/history.js';
import {
  continuationMessage,
  decideContinuation,
  observeWorkerTurn,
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
  readonly stop: ContinuationStop | 'segment-failed';
}

/**
 * Run a worker as one or more session-less host-CLI segments in the same worktree
 * (ADR-MDL-0010 decision 1). A segment that ends with a text-only `end_turn` while the
 * task still has open checklist items continues: the next segment receives the previous
 * prompt, the worker's reply and the open items, appended and never edited. At most
 * three continuations run, within the attempt's one wall-clock budget; a refusal, a
 * permission denial or a stated blocker ends the session. A continuation carries the
 * same invocation, worktree and sandbox: it creates no authority and is not a retry.
 */
export async function runWorkerSession(options: WorkerSessionOptions): Promise<WorkerSession> {
  const {
    flags,
    openItems,
    onSpawned,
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
      stop,
    });
    if (!segment.ok) return done('segment-failed');
    const observation = observeWorkerTurn(attempt.invocation.runtime, segment.process.stdout);
    const decision = decideContinuation({
      enabled: flags.completion_continuation,
      observation,
      open_items: flags.completion_continuation ? openItems() : [],
      continuations_used: continuations,
      remaining_ms: remaining(),
    });
    if (!decision.continue) return done(decision.reason);
    const next = appendHistory(
      history,
      { role: 'assistant', content: observation.final_text ?? '' },
      { role: 'user', content: continuationMessage(decision.open_items) },
    );
    assertAppendOnly(history, next);
    history = next;
    continuations += 1;
  }
}
