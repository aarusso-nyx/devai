---
id: ADR-MDL-0010
title: The model bridge and worker harness honor the 5.5-generation model contract
type: adr
status: proposed
date: 2026-10-15
authority: Architect
supersedes: []
provenance:
  - law/adr/ADR-MDL-0003-live-review-envelope-contract.md
  - law/adr/ADR-MDL-0005-opt-in-experimental-agent-execution.md
  - law/adr/ADR-MDL-0008-provider-enforced-attempt-write-boundary.md
affected_rules:
  - law/policy/campaign-execution.json
  - law/schemas/campaign-execution-policy.schema.json
  - law/policy/experimental-execution.json
  - law/schemas/experimental-execution.schema.json
  - law/policy/model-runtime-registry.json
  - law/schemas/model-runtime-registry.schema.json
  - packages/skills/src/model-bridge/index.ts
  - packages/skills/src/model-bridge/worker-harness.ts
  - packages/skills/src/agent-cli/index.ts
inspector_acceptance:
  - IA-001 -- With completion_continuation off (the default), a text-only end_turn with open checklist items ends the session after one segment.
  - IA-002 -- With it on, the open items of the task record are appended as the next user message, at most three times per task; a stated blocker, a permission denial, a refusal, a tool-use or truncated stop, or an empty checklist stops instead.
  - IA-003 -- A continuation prompt is the previous prompt followed by the worker's reply and the new message; a history that is not a prefix extension of the previous call is refused before any spawn.
  - IA-004 -- With progress_updates on, a model the registry marks thinking_display_updates is called with display updates and the beta header; its progress-update thinking blocks reach the task log; at most two silent-stretch reminders follow five consecutive tool-only steps.
  - IA-005 -- The time signal reads `elapsed Ns / budget Ms` with the budget taken from the attempt wall clock of the Owner activation.
  - IA-006 -- Every claude-cli attempt carries the CLAUDE_CODE_MAX_* caps of experimental-execution.json subagent_caps, and every codex-cli attempt the matching agents configuration; no task packet field changes.
  - IA-007 -- A refusal other than reasoning_extraction is routed once to the fallback model the registry names for the refused model; reasoning_extraction, and a model with no registered fallback, is reported and not retried.
---

# The model bridge and worker harness honor the 5.5-generation model contract

## Status

Proposed on 2026-10-15 (skills overhaul WS-7). The flags this record adds default to off; the
replay acceptance of WS-7 decides whether any campaign turns them on.

## Context

The 5.5-generation Claude models (Opus 5.5, Sonnet 5.5, Fable 5.1) change what a worker
harness has to do:

- A turn can end with `stop_reason: end_turn` and only text while the task is unfinished. Turn
  completion is not task completion.
- Text between tool calls comes back as progress-update `thinking` blocks, empty unless the
  request asks for `thinking.display: "updates"` (beta `thinking-display-updates-2026-08-18`).
- Thinking blocks are bound to the conversation that produced them (preserved thinking). An
  edit to an earlier turn, the system prompt or the tool list invalidates them, so a harness
  must only append.
- Safety classifiers can stop a turn with `stop_reason: "refusal"` and a `stop_details`
  category. A `reasoning_extraction` refusal is about the request itself and is not
  rescued by another model.
- Claude Code reads subagent ceilings from `CLAUDE_CODE_MAX_*` environment variables. That
  is a host limit, separate from delegation authority.

DEVAI dispatches workers as single, session-less host-CLI attempts (ADR-MDL-0005) and calls the
provider APIs only for single-turn reviews (ADR-MDL-0003). So most of these concerns apply at
the attempt boundary. Inside a CLI attempt the host owns the conversation.

## Decision

1. **Completion-aware continuation** (`campaign-execution.json` `harness.flags.completion_continuation`,
   default off). A segment that ends `end_turn` with only text, while the task record
   still has open checklist items, continues. The open items are appended as the next
   user message. Continuation never runs more than three times per task.
   - The checklist is the task record's `intent_diff.planned_files` that the segment did not
     change. It is never inferred from prose.
   - It stops instead when the worker states a blocker (a final line starting
     `BLOCKED:`), when the host reports a permission denial (a protected approval), and
     on any other stop reason.
   - A continuation carries the same task, role, worktree, sandbox and budget. It creates no
     authority, and it is not a retry: the Article 19 ladder and `failure.automatic_retry`
     are unchanged.
2. **Progress display** (`harness.flags.progress_updates`, default off). When the runtime
   registry marks the model `thinking_display_updates`, provider-API calls send
   `thinking: {type: "adaptive", display: "updates"}` with the beta header.
   - Progress-update `thinking` blocks of host-CLI attempts are rendered into the task log.
   - After five consecutive tool-only steps the harness adds one turn-scoped reminder, at
     most twice per task.
3. **Append-only history.** The bridge sends the system prompt and tool list it starts with
   and never changes them. A continuation only appends to the previous call's history;
   anything else is refused (`MODEL_BRIDGE_HISTORY_NOT_APPEND_ONLY`).
4. **Time signal.** A dispatched worker's tool-result and continuation messages end with
   `elapsed Ns / budget Ms`. The budget is the attempt wall clock that
   `round dispatch` already enforces: the Owner activation's `attempt_wall_clock_minutes`
   and the task's `timeout_ms`. It adds no store.
5. **Subagent caps.** `experimental-execution.json` `subagent_caps` sets the host ceilings:
   `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH` and `CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS` for
   claude-cli, and `agents.max_depth` and `agents.max_threads` for codex-cli. This is a
   standing policy entry, not a campaign ceiling. Delegation authority stays in the task
   packet: a worker still may not delegate, and the caps only bound what a host could do if
   a packet ever granted it.
6. **Refusal fallback.** A provider-API refusal whose category is not
   `reasoning_extraction` is retried once on the `refusal_fallback` model that
   `model-runtime-registry.json` `model_features` names for the refused model. The reply
   records the model that answered. A `reasoning_extraction` refusal, or a model with no
   registered fallback, is reported and not retried. Experimental dispatch keeps
   `attempts.fallback: forbidden`, so a refused attempt is reported there and never
   rerouted.

## Consequences

- `model_features` is per runtime and declares features of model ids that runtime serves. It
  does not select models: tier resolution stays in `model-tiers.json`, and the registry
  still has no root `models`.
- The dispatch journal has one `spawned` event per attempt, so continuation and in-run
  reminders are not wired into `round dispatch` until the journal can record
  continuation segments. That needs a later amendment of
  `dispatch-journal-event.schema.json`. Until then the worker-session driver and its
  decisions are library functions, tested against a fake provider.
- Host-CLI attempts own their tool results, so the time signal and the turn-scoped
  reminder reach a CLI worker only at segment boundaries.

## Alternatives Considered

- **Infer completion from the worker's prose.** Rejected: a summary that sounds finished is
  not evidence. Only the task record and the worktree diff decide what is open.
- **Continue without a cap.** Rejected: a worker that cannot finish would spend the whole
  attempt budget. Three continuations bound the cost and leave the Article 19 ladder as the
  escalation path.
- **Treat a continuation as a new attempt.** Rejected: it would spend a ladder rung and a new
  worktree on work that is only unfinished, and `failure.automatic_retry` forbids
  automatic retries.
- **Take the subagent caps from the CMP-0006 execution discipline.** Rejected: those ceilings
  expire with that campaign, and a host limit for every dispatched attempt is a standing
  rule.
- **Reroute refused dispatched attempts.** Rejected: experimental execution forbids
  fallback. A refused attempt is evidence for the Owner, not something to route around.

## Affected Rules

As listed in the frontmatter.

## Inspector Adversarial Acceptance

The seven counterexamples in the frontmatter must fail against an implementation that omits
the corresponding rule and pass against the candidate. They run against fixtures and a fake
provider. No live provider call is part of this acceptance.
