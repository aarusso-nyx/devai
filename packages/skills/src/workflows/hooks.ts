/** Repository-relative path of the generated diagnostic hook script. */
export const HOOK_SCRIPT_PATH = '.devai/hooks/devai-pre-tool-use.mjs';
export const CLAUDE_SETTINGS_PATH = '.claude/settings.json';
export const CODEX_HOOKS_PATH = '.codex/hooks.json';
/** Directory of the push and publication consent receipts the hook looks for (ADR-GOV-0027). */
export const CONSENT_RECEIPT_DIR = '.devai/state/consent';

const FORBIDDEN_ACTIONS_POLICY = 'law/policy/forbidden-actions.json';
const AUTHORITY_POLICY = '.devai/config/authority-policy.json';
const PUSH_PATTERN = '\\bgit\\s+push\\b';
const MATCHERS = ['Bash', 'Edit|Write'] as const;

export type HooksErrorCode = 'WORKFLOW_HOOKS_INPUT_MISSING' | 'WORKFLOW_HOOKS_SETTINGS_INVALID';

function hooksError(code: HooksErrorCode, detail: string): Error {
  return Object.assign(new Error(`${code}: ${detail}`), { code });
}

export interface CompiledCommandRule {
  readonly id: string;
  readonly policy: string;
  readonly patterns: readonly string[];
  readonly message: string;
  /** When set, a current consent receipt of this kind silences the diagnosis. */
  readonly consent?: 'push' | 'publish';
}

export interface CompiledHookRules {
  readonly schemaVersion: '1';
  readonly commands: readonly CompiledCommandRule[];
  /** Write globs per human role, from the allow fs rules of the bound authority policy. */
  readonly roles: Readonly<Record<string, readonly string[]>>;
}

interface ForbiddenAction {
  readonly id: string;
  readonly action: string;
  readonly detect_patterns: readonly string[];
  readonly safer_alternative: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function forbiddenAction(policy: unknown, id: string): ForbiddenAction {
  const actions = isRecord(policy) && Array.isArray(policy['actions']) ? policy['actions'] : [];
  const found = actions.find((action): action is ForbiddenAction => {
    return (
      isRecord(action) &&
      action['id'] === id &&
      Array.isArray(action['detect_patterns']) &&
      action['detect_patterns'].every((pattern) => typeof pattern === 'string')
    );
  });
  if (found === undefined) {
    throw hooksError(
      'WORKFLOW_HOOKS_INPUT_MISSING',
      `${FORBIDDEN_ACTIONS_POLICY} has no ${id} entry; the hook it compiles is refused, not dropped`,
    );
  }
  return found;
}

function rolePaths(authorityPolicy: unknown): Record<string, string[]> {
  const rules =
    isRecord(authorityPolicy) && Array.isArray(authorityPolicy['rules'])
      ? authorityPolicy['rules']
      : undefined;
  if (rules === undefined) {
    throw hooksError(
      'WORKFLOW_HOOKS_INPUT_MISSING',
      `${AUTHORITY_POLICY} is absent or carries no rules; the role-path hook is refused, not dropped`,
    );
  }
  const roles = new Map<string, Set<string>>();
  for (const rule of rules) {
    if (!isRecord(rule) || rule['effect'] !== 'allow') continue;
    const selector = rule['selector'];
    if (!isRecord(selector) || selector['kind'] !== 'fs') continue;
    const glob = selector['canonical_relative_path_glob'];
    const operations = selector['operations'];
    if (typeof glob !== 'string' || !Array.isArray(operations)) continue;
    if (!operations.includes('create') && !operations.includes('update')) continue;
    const subjects = Array.isArray(rule['subjects']) ? rule['subjects'] : [];
    for (const subject of subjects) {
      if (!isRecord(subject) || subject['kind'] !== 'human') continue;
      for (const role of Array.isArray(subject['roles']) ? subject['roles'] : []) {
        if (typeof role !== 'string') continue;
        const globs = roles.get(role) ?? new Set<string>();
        globs.add(glob);
        roles.set(role, globs);
      }
    }
  }
  return Object.fromEntries(
    [...roles.entries()]
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([role, globs]) => [role, [...globs].sort()]),
  );
}

function diagnosis(action: ForbiddenAction): string {
  return `${action.action} is forbidden by ${FORBIDDEN_ACTIONS_POLICY} ${action.id}; ${action.safer_alternative}.`;
}

/**
 * Compiles the diagnostic hook rules: `--no-verify` and publication from the forbidden-action
 * policy, push and publication gated on a consent receipt, and the role write paths from the
 * bound authority policy. A covered control whose input is missing refuses the whole compile.
 */
export function compileHookRules(input: {
  readonly forbiddenActions: unknown;
  readonly authorityPolicy: unknown;
}): CompiledHookRules {
  const noVerify = forbiddenAction(input.forbiddenActions, 'FORBID-NO-VERIFY');
  const publish = forbiddenAction(input.forbiddenActions, 'FORBID-PUBLISH');
  return {
    schemaVersion: '1',
    commands: [
      {
        id: noVerify.id,
        policy: FORBIDDEN_ACTIONS_POLICY,
        patterns: noVerify.detect_patterns,
        message: diagnosis(noVerify),
      },
      {
        id: 'DEVAI-PUSH-CONSENT',
        policy: 'ADR-GOV-0027',
        patterns: [PUSH_PATTERN],
        message: `git push needs a current push consent receipt under ${CONSENT_RECEIPT_DIR}/ (ADR-GOV-0027); push belongs to an explicitly authorized orchestrator operation.`,
        consent: 'push',
      },
      {
        id: publish.id,
        policy: FORBIDDEN_ACTIONS_POLICY,
        patterns: publish.detect_patterns,
        message: `${diagnosis(publish)} A current publish consent receipt under ${CONSENT_RECEIPT_DIR}/ is required (ADR-GOV-0027).`,
        consent: 'publish',
      },
    ],
    roles: rolePaths(input.authorityPolicy),
  };
}

/**
 * The generated hook script. It reads the host's PreToolUse payload on stdin and exits 2 with
 * a message naming the policy when a covered action is seen; otherwise it exits 0. It
 * diagnoses only: the governed operations remain the enforcement layer.
 */
export function renderHookScript(rules: CompiledHookRules): string {
  return `#!/usr/bin/env node
// Generated by devai init bind --workflow-skills (ADR-GOV-0027). Do not edit; re-run the bind.
// Diagnostic PreToolUse hook: exit 2 names the policy a tool call would break. It does not
// enforce anything; DEVAI operations and checks remain the enforcement layer.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const RULES = ${JSON.stringify(rules, null, 2)};
const ROOT = realpathSync(resolve(dirname(fileURLToPath(import.meta.url)), '../..'));

function report(message) {
  process.stderr.write(\`DEVAI (diagnostic hook): \${message}\\n\`);
  process.exit(2);
}

function consentCurrent(kind) {
  try {
    const receipt = JSON.parse(readFileSync(resolve(ROOT, '${CONSENT_RECEIPT_DIR}', \`\${kind}.json\`), 'utf8'));
    return receipt?.effect === kind && Date.parse(receipt?.expires_at) > Date.now();
  } catch {
    return false;
  }
}

function globRegExp(glob) {
  let source = '';
  for (let index = 0; index < glob.length; index += 1) {
    const char = glob[index];
    if (char === '*' && glob[index + 1] === '*') {
      source += '.*';
      index += 1;
    } else if (char === '*') source += '[^/]*';
    else if (char === '?') source += '[^/]';
    else source += char.replace(/[.+^\${}()|[\\]\\\\]/g, '\\\\$&');
  }
  return new RegExp(\`^\${source}$\`);
}

function canonical(path) {
  let existing = path;
  const rest = [];
  while (!existsSync(existing) && dirname(existing) !== existing) {
    rest.unshift(basename(existing));
    existing = dirname(existing);
  }
  return join(realpathSync(existing), ...rest);
}

function commandOf(input) {
  const command = input?.command ?? input?.cmd;
  return Array.isArray(command) ? command.join(' ') : typeof command === 'string' ? command : '';
}

function pathsOf(input) {
  const paths = [input?.file_path, input?.path, input?.notebook_path].filter(
    (value) => typeof value === 'string',
  );
  const patch = [input?.patch, input?.input, commandOf(input)].find(
    (value) => typeof value === 'string' && value.includes('*** Begin Patch'),
  );
  if (patch !== undefined) {
    for (const match of patch.matchAll(/^\\*\\*\\* (?:Add|Update|Delete) File: (.+)$/gm)) {
      paths.push(match[1].trim());
    }
  }
  return paths;
}

let payload;
try {
  payload = JSON.parse(readFileSync(0, 'utf8'));
} catch {
  process.exit(0);
}
const input = payload?.tool_input ?? {};
const command = commandOf(input);
for (const rule of command.length > 0 ? RULES.commands : []) {
  if (!rule.patterns.some((pattern) => new RegExp(pattern).test(command))) continue;
  if (rule.consent !== undefined && consentCurrent(rule.consent)) continue;
  report(\`\${rule.id}: \${rule.message}\`);
}
const role = process.env.DEVAI_ROLE;
const globs = role === undefined ? undefined : RULES.roles[role];
if (globs !== undefined) {
  const base = typeof payload?.cwd === 'string' ? payload.cwd : process.cwd();
  for (const path of pathsOf(input)) {
    const absolute = canonical(isAbsolute(path) ? path : resolve(base, path));
    const target = relative(ROOT, absolute).split('\\\\').join('/');
    if (target.startsWith('..') || !globs.some((glob) => globRegExp(glob).test(target))) {
      report(
        \`the declared role \${role} may not write \${target}; it is outside the role's paths (Constitution Article 6; ${AUTHORITY_POLICY}).\`,
      );
    }
  }
}
process.exit(0);
`;
}

/** The hook command each host runs; the script path is the ownership marker in the merge. */
export function hookCommand(host: 'claude' | 'codex'): string {
  return host === 'claude'
    ? `node "$CLAUDE_PROJECT_DIR/${HOOK_SCRIPT_PATH}" claude`
    : `node "$(git rev-parse --show-toplevel)/${HOOK_SCRIPT_PATH}" codex`;
}

function ownedHook(hook: unknown): boolean {
  return (
    isRecord(hook) &&
    typeof hook['command'] === 'string' &&
    hook['command'].includes(HOOK_SCRIPT_PATH)
  );
}

/**
 * Merges the DEVAI PreToolUse entries into a host settings document: every other key, event
 * and hook is preserved, a DEVAI hook already present is updated in place, and a document that
 * already holds exactly these entries is returned byte-for-byte unchanged. An unparsable
 * document is refused rather than overwritten.
 */
export function mergeHookSettings(
  existing: string | null,
  host: 'claude' | 'codex',
  path: string,
): string {
  let document: Record<string, unknown> = {};
  if (existing !== null && existing.trim().length > 0) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(existing);
    } catch {
      throw hooksError('WORKFLOW_HOOKS_SETTINGS_INVALID', `${path} is not valid JSON`);
    }
    if (!isRecord(parsed))
      throw hooksError('WORKFLOW_HOOKS_SETTINGS_INVALID', `${path} is not an object`);
    document = parsed;
  }
  const hooks = document['hooks'] ?? {};
  if (!isRecord(hooks))
    throw hooksError('WORKFLOW_HOOKS_SETTINGS_INVALID', `${path} hooks is not an object`);
  const preToolUse = hooks['PreToolUse'] ?? [];
  if (!Array.isArray(preToolUse)) {
    throw hooksError('WORKFLOW_HOOKS_SETTINGS_INVALID', `${path} hooks.PreToolUse is not an array`);
  }
  const command = hookCommand(host);
  const groups: unknown[] = structuredClone(preToolUse);
  for (const matcher of MATCHERS) {
    const group = groups.find(
      (candidate) =>
        isRecord(candidate) &&
        candidate['matcher'] === matcher &&
        Array.isArray(candidate['hooks']) &&
        candidate['hooks'].some(ownedHook),
    ) as { hooks: Record<string, unknown>[] } | undefined;
    if (group === undefined) {
      groups.push({ matcher, hooks: [{ type: 'command', command }] });
      continue;
    }
    group.hooks = group.hooks.map((hook) =>
      ownedHook(hook) ? { ...hook, type: 'command', command } : hook,
    );
  }
  if (existing !== null && JSON.stringify(groups) === JSON.stringify(preToolUse)) return existing;
  return `${JSON.stringify({ ...document, hooks: { ...hooks, PreToolUse: groups } }, null, 2)}\n`;
}

export interface HookFile {
  readonly path: string;
  readonly content: string;
}

/** The three hook files for a target: the script, and the merged Claude and Codex settings. */
export function buildHookFiles(input: {
  readonly forbiddenActions: unknown;
  readonly authorityPolicy: unknown;
  readonly claudeSettings: string | null;
  readonly codexHooks: string | null;
}): readonly HookFile[] {
  const rules = compileHookRules(input);
  return [
    { path: HOOK_SCRIPT_PATH, content: renderHookScript(rules) },
    {
      path: CLAUDE_SETTINGS_PATH,
      content: mergeHookSettings(input.claudeSettings, 'claude', CLAUDE_SETTINGS_PATH),
    },
    {
      path: CODEX_HOOKS_PATH,
      content: mergeHookSettings(input.codexHooks, 'codex', CODEX_HOOKS_PATH),
    },
  ];
}
