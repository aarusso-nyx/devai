# Workflow skills and diagnostic hooks

DEVAI ships four workflow skills: `devai-campaign`, `devai-backlog-harvest`,
`devai-resource-control` and `devai-review-control`. They are prose procedures for a
DEVAI-governed repository. Unlike the [recipes](../reference/recipes/README.md), no
deterministic operation sits behind them. One bind installs them for Claude Code and for Codex,
plus PreToolUse hooks that point out actions the policy forbids.

The capability is **opt-in** and arrives in DEVAI 2.7.0 (`MIG-2.7.0-workflow-skills`,
[ADR-GOV-0027](../../law/adr/ADR-GOV-0027-workflow-skill-adapters-and-diagnostic-hooks.md), still
proposed). A repository that never runs the bind sees no change.

## Bind

Preview the plan, then write it:

```sh
pnpm exec devai init bind --workflow-skills --target . --as-role architect
pnpm exec devai init bind --workflow-skills --target . --as-role architect --write
```

The repository must already be bound (`init bind --full`): the bind reads `devai_version` from
`.devai/config/project.json` and the role paths from `.devai/config/authority-policy.json`.
`--workflow-skills` cannot be combined with another binding selector.

| Written                                      | For         | Contents                                                                  |
| -------------------------------------------- | ----------- | ------------------------------------------------------------------------- |
| `.claude/skills/<name>/SKILL.md`             | Claude Code | The shared skill with the Claude-only keys added to its front matter      |
| `.agents/skills/<name>/SKILL.md`             | Codex       | The shared skill, byte for byte                                           |
| `.agents/skills/<name>/agents/openai.yaml`   | Codex       | Invocation policy and display metadata                                    |
| `.devai/hooks/devai-pre-tool-use.mjs`        | both        | The generated diagnostic hook                                             |
| `.claude/settings.json`                      | Claude Code | `PreToolUse` entries for `Bash` and `Edit\|Write`, merged into the file   |
| `.codex/hooks.json`                          | Codex       | The same entries, merged into the file                                    |
| `.devai/config/workflow-skills-binding.json` | DEVAI       | The binding receipt: skills, pinned version and digest of each owned file |

Everything after the front matter is the same in both hosts. `devai-campaign` and
`devai-resource-control` run only when you name them: in Claude Code with
`disable-model-invocation: true`, in Codex with `allow_implicit_invocation: false`.

Running the bind again writes nothing unless the package changed. `init upgrade` refreshes the
skills and hooks at the installed version in its `workflow-skills` segment, and only in a
repository that holds the binding receipt.

## Refusals

The bind checks everything before it writes. On any refusal it writes nothing:

| Code                                 | Cause                                                                                                                         |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `WORKFLOW_SKILL_DUPLICATE`           | A skill of the same name already exists in `.claude/skills`, `.agents/skills` or `.codex/skills` and DEVAI did not install it |
| `WORKFLOW_SKILL_DRIFT`               | A file DEVAI installed has been edited since the bind                                                                         |
| `WORKFLOW_SKILL_SCHEMA_UNSUPPORTED`  | The bound `devai_version` does not support the skill's `metadata.devai-workflow-schema`                                       |
| `WORKFLOW_SKILL_INVOCATION_MISMATCH` | The Claude and Codex invocation policies of a skill disagree                                                                  |
| `WORKFLOW_SKILL_HOST_SYNTAX`         | A shared skill contains `` !`cmd` ``, `$ARGUMENTS` or `${CLAUDE_*}`                                                           |
| `WORKFLOW_SKILL_OPENAI_YAML_INVALID` | `agents/openai.yaml` does not parse or has an unexpected shape. Codex would quietly fall back to implicit invocation          |
| `WORKFLOW_HOOKS_SETTINGS_INVALID`    | `.claude/settings.json` or `.codex/hooks.json` is not valid JSON. It is never overwritten                                     |
| `WORKFLOW_HOOKS_INPUT_MISSING`       | The forbidden-action policy or the bound authority policy lacks an input a hook needs                                         |

To clear a duplicate, remove or rename your copy. Personal copies in `~/.claude/skills` or
`~/.codex/skills` are outside the repository: the bind does not see them, so remove them
yourself to avoid two catalog entries.

## What the hooks do

The hooks **diagnose; they do not enforce**. When a tool call matches a covered action, the
hook exits 2 with a message naming the policy, and the host shows that message to the agent.
For any other call, or a payload the hook cannot read, it exits 0. Enforcement stays with DEVAI
operations, `devai check` and the pre-push hook.

| Action                                     | Source                                                    | Silenced by                                             |
| ------------------------------------------ | --------------------------------------------------------- | ------------------------------------------------------- |
| `--no-verify` in a command                 | `FORBID-NO-VERIFY` in `law/policy/forbidden-actions.json` | nothing                                                 |
| `git push`                                 | ADR-GOV-0027                                              | a current `.devai/state/consent/push.json`              |
| `npm`/`pnpm`/`yarn publish`                | `FORBID-PUBLISH`                                          | a current `.devai/state/consent/publish.json`           |
| An `Edit`/`Write` outside the role's paths | allow rules of `.devai/config/authority-policy.json`      | no `DEVAI_ROLE` set, or a role with no human path rules |

A consent receipt is a JSON file `{"effect": "push", "expires_at": "<ISO 8601>"}` (or
`"publish"`) that has not yet expired. The protocol is proposed in ADR-GOV-0027, and no DEVAI
operation writes these receipts yet.

The role-path hook reads the session's role from the `DEVAI_ROLE` environment variable.

Your own hooks and settings are kept. The merge adds or updates only the entries whose command
runs `.devai/hooks/devai-pre-tool-use.mjs`. Codex hooks may have to be switched on in your Codex
configuration before Codex runs `.codex/hooks.json`.
