// ADR-GOV-0027 IA-003, IA-004: the hooks merge preserves and is idempotent, and the generated
// hook diagnoses the covered actions with exit 2 naming the policy.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildHookFiles,
  compileHookRules,
  HOOK_SCRIPT_PATH,
  hookCommand,
  mergeHookSettings,
  renderHookScript,
} from '../../src/workflows/index.js';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const FORBIDDEN = JSON.parse(
  readFileSync(join(REPO, 'law/policy/forbidden-actions.json'), 'utf8'),
) as { actions: { id: string }[] };
const AUTHORITY = {
  rules: [
    {
      effect: 'allow',
      selector: {
        kind: 'fs',
        canonical_relative_path_glob: 'packages/**',
        operations: ['create', 'update'],
      },
      subjects: [{ kind: 'human', roles: ['engineer'] }],
    },
    {
      effect: 'allow',
      selector: {
        kind: 'fs',
        canonical_relative_path_glob: 'law/**',
        operations: ['create', 'update'],
      },
      subjects: [{ kind: 'human', roles: ['architect'] }],
    },
    {
      effect: 'allow',
      selector: { kind: 'fs', canonical_relative_path_glob: 'record/**', operations: ['create'] },
      subjects: [{ kind: 'derived-machine', actor: 'binding' }],
    },
  ],
};
const USER_SETTINGS = `{
  "model": "opus",
  "permissions": { "allow": ["Bash(ls:*)"] },
  "hooks": {
    "PreToolUse": [
      { "matcher": "Bash", "hooks": [{ "type": "command", "command": "./user-guard.sh" }] }
    ],
    "Stop": [{ "hooks": [{ "type": "command", "command": "say done" }] }]
  }
}
`;
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function inputs(overrides: Record<string, unknown> = {}) {
  return { forbiddenActions: FORBIDDEN, authorityPolicy: AUTHORITY, ...overrides };
}

describe('hooks settings merge', () => {
  it('adds the Bash and Edit|Write entries to an absent file', () => {
    const merged = JSON.parse(mergeHookSettings(null, 'claude', '.claude/settings.json')) as {
      hooks: { PreToolUse: { matcher: string; hooks: { command: string }[] }[] };
    };
    expect(merged.hooks.PreToolUse).toEqual([
      { matcher: 'Bash', hooks: [{ type: 'command', command: hookCommand('claude') }] },
      { matcher: 'Edit|Write', hooks: [{ type: 'command', command: hookCommand('claude') }] },
    ]);
  });

  it('preserves every existing key, event and user hook', () => {
    const merged = JSON.parse(mergeHookSettings(USER_SETTINGS, 'claude', 's')) as Record<
      string,
      unknown
    >;
    const user = JSON.parse(USER_SETTINGS) as Record<string, unknown> & {
      hooks: { PreToolUse: unknown[]; Stop: unknown[] };
    };
    expect(merged['model']).toBe('opus');
    expect(merged['permissions']).toEqual(user['permissions']);
    const hooks = merged['hooks'] as { PreToolUse: unknown[]; Stop: unknown[] };
    expect(hooks.Stop).toEqual(user.hooks.Stop);
    expect(hooks.PreToolUse.slice(0, 1)).toEqual(user.hooks.PreToolUse);
    expect(hooks.PreToolUse).toHaveLength(3);
  });

  it.each(['claude', 'codex'] as const)(
    'is idempotent for %s: a second merge is byte-identical',
    (host) => {
      const once = mergeHookSettings(USER_SETTINGS, host, 's');
      expect(mergeHookSettings(once, host, 's')).toBe(once);
    },
  );

  it('updates a stale DEVAI entry in place without duplicating it', () => {
    const stale = mergeHookSettings(USER_SETTINGS, 'claude', 's').replaceAll(
      hookCommand('claude'),
      `node ${HOOK_SCRIPT_PATH} old`,
    );
    const merged = JSON.parse(mergeHookSettings(stale, 'claude', 's')) as {
      hooks: { PreToolUse: { hooks: { command: string }[] }[] };
    };
    const commands = merged.hooks.PreToolUse.flatMap((group) =>
      group.hooks.map((hook) => hook.command),
    );
    expect(commands).toEqual(['./user-guard.sh', hookCommand('claude'), hookCommand('claude')]);
  });

  it.each([
    ['invalid JSON', '{ "hooks": '],
    ['a non-object document', '[]'],
    ['a non-object hooks key', '{ "hooks": [] }'],
    ['a non-array PreToolUse', '{ "hooks": { "PreToolUse": {} } }'],
  ])('refuses %s rather than overwriting it', (_label, text) => {
    expect(() => mergeHookSettings(text, 'codex', '.codex/hooks.json')).toThrow(
      /^WORKFLOW_HOOKS_SETTINGS_INVALID: \.codex\/hooks\.json/u,
    );
  });

  it('builds the script and both host files, each host with its own command', () => {
    const files = buildHookFiles({ ...inputs(), claudeSettings: USER_SETTINGS, codexHooks: null });
    expect(files.map((entry) => entry.path)).toEqual([
      HOOK_SCRIPT_PATH,
      '.claude/settings.json',
      '.codex/hooks.json',
    ]);
    expect(files[1]?.content).toContain('$CLAUDE_PROJECT_DIR');
    expect(files[2]?.content).toContain('git rev-parse --show-toplevel');
    expect(files[2]?.content).not.toContain('CLAUDE_PROJECT_DIR');
  });
});

describe('hooks compiler inputs', () => {
  it('compiles the role write globs from human allow fs rules only', () => {
    expect(compileHookRules(inputs()).roles).toEqual({
      architect: ['law/**'],
      engineer: ['packages/**'],
    });
  });

  it.each(['FORBID-NO-VERIFY', 'FORBID-PUBLISH'])('refuses when %s is missing', (id) => {
    const policy = {
      ...FORBIDDEN,
      actions: FORBIDDEN.actions.filter((action) => action.id !== id),
    };
    expect(() => compileHookRules(inputs({ forbiddenActions: policy }))).toThrow(
      new RegExp(`^WORKFLOW_HOOKS_INPUT_MISSING: .*${id}`, 'u'),
    );
  });

  it('refuses when the authority policy is absent', () => {
    expect(() => compileHookRules(inputs({ authorityPolicy: undefined }))).toThrow(
      /^WORKFLOW_HOOKS_INPUT_MISSING: \.devai\/config\/authority-policy\.json/u,
    );
  });
});

describe('generated diagnostic hook', () => {
  function repository(): string {
    const root = mkdtempSync(join(tmpdir(), 'devai-hook-'));
    roots.push(root);
    mkdirSync(join(root, '.devai/hooks'), { recursive: true });
    writeFileSync(join(root, HOOK_SCRIPT_PATH), renderHookScript(compileHookRules(inputs())));
    return root;
  }

  function run(root: string, payload: unknown, env: Record<string, string> = {}) {
    const result = spawnSync(process.execPath, [join(root, HOOK_SCRIPT_PATH), 'claude'], {
      cwd: root,
      input: typeof payload === 'string' ? payload : JSON.stringify(payload),
      env: { PATH: process.env['PATH'] ?? '', ...env },
      encoding: 'utf8',
    });
    return { status: result.status, stderr: result.stderr };
  }

  const bash = (command: string) => ({ tool_name: 'Bash', tool_input: { command } });

  it.each([
    ['git commit --no-verify -m wip', 'FORBID-NO-VERIFY', 'law/policy/forbidden-actions.json'],
    ['git push origin feature', 'DEVAI-PUSH-CONSENT', 'ADR-GOV-0027'],
    ['pnpm publish --access public', 'FORBID-PUBLISH', 'law/policy/forbidden-actions.json'],
  ])('exits 2 for %s naming %s', (command, id, policy) => {
    const result = run(repository(), bash(command));
    expect(result.status).toBe(2);
    expect(result.stderr).toContain(id);
    expect(result.stderr).toContain(policy);
  });

  it('exits 0 for an unrelated command and for an unreadable payload', () => {
    const root = repository();
    expect(run(root, bash('git status')).status).toBe(0);
    expect(run(root, 'not json').status).toBe(0);
  });

  it('is silenced only by a current consent receipt of the matching kind', () => {
    const root = repository();
    const receipt = (kind: string, effect: string, expires: string) => {
      mkdirSync(join(root, '.devai/state/consent'), { recursive: true });
      writeFileSync(
        join(root, `.devai/state/consent/${kind}.json`),
        JSON.stringify({ effect, expires_at: expires }),
      );
    };
    receipt('push', 'push', '2000-01-01T00:00:00Z');
    expect(run(root, bash('git push')).status).toBe(2);
    receipt('push', 'publish', '2999-01-01T00:00:00Z');
    expect(run(root, bash('git push')).status).toBe(2);
    receipt('push', 'push', '2999-01-01T00:00:00Z');
    expect(run(root, bash('git push')).status).toBe(0);
    expect(run(root, bash('npm publish')).status).toBe(2);
    expect(run(root, bash('git push --no-verify')).status).toBe(2);
  });

  it('diagnoses a write outside the declared role paths, including through apply_patch', () => {
    const root = repository();
    const engineer = { DEVAI_ROLE: 'engineer' };
    const write = (path: string) => ({ tool_name: 'Write', tool_input: { file_path: path } });
    const refused = run(root, write(join(root, 'law/constitution.md')), engineer);
    expect(refused.status).toBe(2);
    expect(refused.stderr).toContain('law/constitution.md');
    expect(refused.stderr).toContain('Article 6');
    expect(run(root, write('packages/cli/src/x.ts'), engineer).status).toBe(0);
    expect(run(root, write('../outside.md'), engineer).status).toBe(2);
    const patch = {
      tool_name: 'apply_patch',
      tool_input: { command: '*** Begin Patch\n*** Add File: law/x.md\n+x\n*** End Patch' },
    };
    expect(run(root, patch, engineer).status).toBe(2);
  });

  it('stays silent without a declared role or for a role the policy grants no paths', () => {
    const root = repository();
    const write = { tool_name: 'Edit', tool_input: { file_path: 'law/x.md' } };
    expect(run(root, write).status).toBe(0);
    expect(run(root, write, { DEVAI_ROLE: 'inspector' }).status).toBe(0);
  });
});
