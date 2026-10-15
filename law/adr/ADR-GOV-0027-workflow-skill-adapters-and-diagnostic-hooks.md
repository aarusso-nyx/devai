---
id: ADR-GOV-0027
title: Workflow skills are installed per host by init bind, with diagnostic PreToolUse hooks compiled from policy
type: adr
status: proposed
date: 2026-10-15
authority: Architect
supersedes: []
provenance:
  - packages/skills/resources/workflows/README.md (the workflow skill source and host adapter contract)
  - law/policy/forbidden-actions.json (FORBID-NO-VERIFY, FORBID-PUBLISH)
  - law/constitution.md Article 6 (write authority by path)
  - ADR-GOV-0020 (canonical instructions and host projections)
  - ADR-AUT-0003 (governed adopter path authority by path classes)
affected_rules:
  - law/policy/adopter-migrations.json
  - law/schemas/adopter-migrations.schema.json
  - packages/skills/src/workflows/bundle.ts
  - packages/skills/src/workflows/hooks.ts
  - packages/cli/src/commands/init/bind-workflow-skills.ts
  - packages/cli/src/commands/init/upgrade.ts
  - packages/cli/src/authority/policy-additive-rules.ts
inspector_acceptance:
  - IA-001 -- init bind --workflow-skills on a fixture adopter writes each workflow skill under .claude/skills and .agents/skills with byte-identical bodies; the Claude front matter is the core keys followed by the overlay keys, and the Codex SKILL.md is the source bytes.
  - IA-002 -- Each fail-closed rule refuses with its own code and writes nothing; an overlay that disables model invocation beside an openai.yaml that allows implicit invocation, a shared body with $ARGUMENTS, a malformed openai.yaml, a same-name skill under .codex/skills, and a schema the bound version does not support.
  - IA-003 -- The hooks merge preserves every existing key and hook in .claude/settings.json and .codex/hooks.json, and a second bind leaves both files byte-identical.
  - IA-004 -- The generated hook exits 2 naming the policy for git commit --no-verify, git push without a current push consent receipt and pnpm publish without a publish consent receipt, and for a write outside the declared role's paths; it exits 0 for an unrelated command.
---

# Workflow skills are installed per host by init bind, with diagnostic PreToolUse hooks compiled from policy

## Status

Proposed on 2026-10-15. The record is not binding while its status is `proposed`. The
implementation it describes ships behind an opt-in bind selector, so an adopter that does not
run it sees only the rematerialized authority policy.

## Context

`packages/skills/resources/workflows/` holds four prose workflow skills (no deterministic
operation behind them, unlike the recipes) as canonical source only. Each bundle is a
spec-only `SKILL.md`, a Claude-only `claude.overlay.yaml` and a Codex `agents/openai.yaml`.
Nothing installed them, so adopters kept per-user global copies that drift. Host execution
intent that a skill cannot carry (do not bypass hooks, do not push or publish without consent,
do not write outside the role's paths) lived only in prose.

## Decision

1. **Resource kind.** A workflow skill is a directory under `resources/workflows/<name>/` with
   the three files above and `metadata.devai-workflow-schema` in `SKILL.md`. Schema `'1'` is
   installable when the target pins DEVAI 2.7.0 or newer; the package keeps the support table
   in `WORKFLOW_SCHEMA_SUPPORT`.
2. **Selector.** `devai init bind --workflow-skills [--write]` is a binding selector of the
   registered `init bind` action, exclusive with the other selectors, like `--host-adapter` and
   `--tracking-adapter`. No new action-registry entry is added. Without `--write` it reports the
   plan.
3. **Outputs.** Claude Code: `.claude/skills/<name>/SKILL.md` with the overlay keys appended to
   the authored core front matter. Codex: `.agents/skills/<name>/SKILL.md` verbatim and
   `agents/openai.yaml` copied after validation. The body is byte-identical in both hosts.
4. **Fail closed.** Each rule has its own code and stops the install before any write:
   `WORKFLOW_SKILL_INVOCATION_MISMATCH`, `WORKFLOW_SKILL_HOST_SYNTAX`,
   `WORKFLOW_SKILL_OPENAI_YAML_INVALID`, `WORKFLOW_SKILL_DUPLICATE` (a same-name skill in
   `.claude/skills`, `.agents/skills` or `.codex/skills` that DEVAI did not install, or a recipe
   name), `WORKFLOW_SKILL_SCHEMA_UNSUPPORTED`, plus `WORKFLOW_SKILL_SOURCE_INVALID` and
   `WORKFLOW_SKILL_DRIFT` (an installed file edited since the bind).
5. **Hooks compiler.** The same selector generates `.devai/hooks/devai-pre-tool-use.mjs` and
   merges `PreToolUse` entries with matchers `Bash` and `Edit|Write` into
   `.claude/settings.json` and `.codex/hooks.json`. The merge never removes or reorders an
   existing key or hook, updates the DEVAI entry in place, and leaves a file that already holds
   it byte-identical; an unparsable file is refused, never overwritten. Inputs:
   `FORBID-NO-VERIFY` and `FORBID-PUBLISH` from `law/policy/forbidden-actions.json`, a push rule
   (`git push`), and the per-role write globs of the bound
   `.devai/config/authority-policy.json` (allow `fs` rules with human subjects). A missing input
   refuses the install (`WORKFLOW_HOOKS_INPUT_MISSING`) rather than dropping the control.
6. **Hooks diagnose; operations enforce.** The hook exits 2 with a message naming the policy and
   otherwise exits 0, including on a payload it cannot read. It is not an enforcement layer: the
   governed operations, the pre-push hook and `devai check` keep enforcing.
7. **Consent receipts (proposed protocol).** A push or publication is not diagnosed while
   `.devai/state/consent/push.json` or `.devai/state/consent/publish.json` holds
   `{"effect": "<kind>", "expires_at": "<ISO 8601>"}` with a future expiry. Writing those
   receipts belongs to an authorized orchestrator operation that this record does not define.
8. **Role declaration.** The role-path hook reads the declared role from `DEVAI_ROLE`. With no
   declared role, or a role the authority policy grants no human `fs` paths, it is silent.
9. **Receipt and upgrade.** The bind records `.devai/config/workflow-skills-binding.json` with
   the sha256 of every file it owns. `init upgrade` runs a new `workflow-skills` segment, last in
   canonical order, only where that receipt exists, at the installed version.
10. **Subagent ceilings are not compiled.** No standing subagent-ceiling policy exists (the
    `law/policy/campaign-execution.json` ceilings belong to the CMP-0006 exception), so no hook
    or host setting is generated for them.

## Consequences

- An adopter gets the four workflow skills once per host and no duplicate catalog entries.
- `init bind` and `init upgrade` gain derived binding authority over `.claude/skills`,
  `.agents/skills`, `.claude/settings.json`, `.codex/hooks.json`, `.devai/hooks` and the
  receipt; every adopter's authority policy is rematerialized (`MIG-2.7.0-workflow-skills`).
- The workflow-skills files are outside the closed bind-journal set: an in-process failure rolls
  them back, but a crash during `init upgrade` can leave current-version skill files that the next
  upgrade rewrites.
- Risk: a hook that misreads a payload reports a false positive. Mitigation: it only diagnoses,
  and the message names the policy to check.

## Alternatives Considered

- **A new `init skills` action.** Rejected: binding selectors already express opt-in adopter
  capabilities, and a new action needs its own authority contract for the same write set.
- **A `devai hook` CLI action as the hook command.** Rejected for now: it would add a public
  action and start the CLI on every tool call. A generated script needs only Node.
- **Hooks that block.** Rejected: hooks run in the host, outside DEVAI's authority boundary, and
  can be disabled by the user; enforcement there would be weaker than the operations that already
  enforce.

## Affected Rules

As listed in the frontmatter.

## Inspector Adversarial Acceptance

The four counterexamples in the frontmatter must fail against an implementation that omits the
corresponding rule and pass against the candidate.
