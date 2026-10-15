// Inspector acceptance (ADR-GOV-0027): devai init bind --workflow-skills on a fixture adopter
// that already uses both hosts installs identical SKILL bodies per host, differing only in
// front matter and the Codex sidecar, merges the hooks without losing user entries, is
// idempotent, writes nothing on a refusal, and is admitted by the production broker.
import { runWithAuthorityHostEffects } from '@devai-nyx/authority';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { CAC } from 'cac';
import { withAuthorityHostTestScope } from '../../../skills/tests/unit/authority-host-test-scope.js';
import { runWithAuthorityPolicyMaterialization } from '../../src/authority/command-capabilities.js';
import { createAuthorityHostBroker } from '../../src/authority/broker.js';
import { initBind } from '../../src/commands/init/index.js';
import {
  planWorkflowSkillsBind,
  WORKFLOW_SKILLS_RECEIPT,
  writeWorkflowSkillsPlan,
} from '../../src/commands/init/bind-workflow-skills.js';
import { getFullRegistry, type RegistryEntry } from '../../src/define-command.js';
import { resolveCliVersion } from '../../src/version.js';

const { cac } = createRequire(import.meta.url)('../../node_modules/cac/index-compat.js') as {
  cac: (name?: string) => CAC;
};

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const SKILLS = [
  'devai-backlog-harvest',
  'devai-campaign',
  'devai-resource-control',
  'devai-review-control',
];
const USER_CLAUDE_SETTINGS = `${JSON.stringify(
  {
    model: 'opus',
    hooks: {
      PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: './guard.sh' }] }],
      SessionStart: [{ hooks: [{ type: 'command', command: 'echo hi' }] }],
    },
  },
  null,
  2,
)}\n`;
const USER_CODEX_HOOKS = `${JSON.stringify(
  { hooks: { PostToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'log' }] }] } },
  null,
  2,
)}\n`;
const USER_SKILL = '---\nname: user-skill\ndescription: An adopter skill.\n---\n\nBody.\n';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function put(repo: string, path: string, content: string): void {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), content);
}

/** An adopter bound at 2.7.0 that already uses Claude Code and Codex. */
function adopter(): string {
  const root = mkdtempSync(join(tmpdir(), 'devai-workflow-skills-'));
  roots.push(root);
  put(
    root,
    '.devai/config/project.json',
    `${JSON.stringify({ schemaVersion: '1.0.0', name: 'adopter', profile: 'tier1', devai_version: '2.7.0' }, null, 2)}\n`,
  );
  put(
    root,
    '.devai/config/authority-policy.json',
    readFileSync(join(ROOT, '.devai/config/authority-policy.json'), 'utf8'),
  );
  put(root, '.claude/settings.json', USER_CLAUDE_SETTINGS);
  put(root, '.codex/hooks.json', USER_CODEX_HOOKS);
  put(root, '.claude/skills/user-skill/SKILL.md', USER_SKILL);
  put(root, '.agents/skills/user-skill/SKILL.md', USER_SKILL);
  return root;
}

/** Every file under the repository, path → bytes. */
function snapshot(root: string): Record<string, string> {
  return Object.fromEntries(
    readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => {
        const path = join(entry.parentPath, entry.name);
        return [path.slice(root.length + 1), readFileSync(path, 'utf8')];
      })
      .sort(([a = ''], [b = '']) => (a < b ? -1 : 1)),
  );
}

function split(markdown: string): { front: Record<string, unknown>; body: string } {
  const match = /^---\n([\s\S]*?)\n---\n/u.exec(markdown);
  if (match === null) throw new Error('no front matter');
  return {
    front: parseYaml(match[1] ?? '') as Record<string, unknown>,
    body: markdown.slice(match[0].length),
  };
}

async function bind(argv: readonly string[]) {
  const cli = cac('devai-workflow-skills-fixture');
  initBind.register(cli);
  const previous = {
    argv: process.argv,
    exitCode: process.exitCode,
    stdout: process.stdout.write,
    stderr: process.stderr.write,
  };
  let stdout = '';
  let stderr = '';
  try {
    process.argv = ['node', 'devai', 'init-bind', ...argv];
    process.exitCode = undefined;
    process.stdout.write = ((chunk: unknown) => {
      stdout += String(chunk);
      return true;
    }) as typeof process.stdout.write;
    process.stderr.write = ((chunk: unknown) => {
      stderr += String(chunk);
      return true;
    }) as typeof process.stderr.write;
    cli.parse(process.argv, { run: false });
    await withAuthorityHostTestScope(() =>
      runWithAuthorityPolicyMaterialization(
        () => ({
          path: '.devai/config/authority-policy.json',
          operation: 'unchanged',
          digest_sha256: 'a'.repeat(64),
        }),
        () => cli.runMatchedCommand(),
      ),
    );
    return { exit: process.exitCode ?? 0, stdout, stderr };
  } finally {
    process.argv = previous.argv;
    process.exitCode = previous.exitCode;
    process.stdout.write = previous.stdout;
    process.stderr.write = previous.stderr;
  }
}

describe('devai init bind --workflow-skills', () => {
  it('yields identical SKILL bodies in both hosts, differing only in front matter and sidecar', async () => {
    const root = adopter();
    const result = await bind(['--workflow-skills', '--target', root, '--write']);
    expect(result.stderr, result.stderr).toBe('');
    expect(result.exit).toBe(0);
    for (const name of SKILLS) {
      const source = readFileSync(
        join(ROOT, 'packages/skills/resources/workflows', name, 'SKILL.md'),
        'utf8',
      );
      const overlay = parseYaml(
        readFileSync(
          join(ROOT, 'packages/skills/resources/workflows', name, 'claude.overlay.yaml'),
          'utf8',
        ),
      ) as Record<string, unknown>;
      const claude = readFileSync(join(root, '.claude/skills', name, 'SKILL.md'), 'utf8');
      const codex = readFileSync(join(root, '.agents/skills', name, 'SKILL.md'), 'utf8');
      expect(codex).toBe(source);
      expect(split(claude).body).toBe(split(codex).body);
      expect(split(claude).front).toEqual({ ...split(codex).front, ...overlay });
      expect(readdirSync(join(root, '.claude/skills', name), { recursive: true })).toEqual([
        'SKILL.md',
      ]);
      expect(readdirSync(join(root, '.agents/skills', name), { recursive: true }).sort()).toEqual([
        'SKILL.md',
        'agents',
        'agents/openai.yaml',
      ]);
    }
    const receipt = JSON.parse(readFileSync(join(root, WORKFLOW_SKILLS_RECEIPT), 'utf8')) as {
      skills: string[];
      pinned_version: string;
      files: Record<string, string>;
    };
    expect(receipt.skills).toEqual(SKILLS);
    expect(receipt.pinned_version).toBe('2.7.0');
    expect(Object.keys(receipt.files)).toHaveLength(13);
    expect(receipt.files).not.toHaveProperty('.claude/settings.json');
  });

  it('merges the hooks, keeps the adopter entries and skills, and a re-run writes nothing', async () => {
    const root = adopter();
    await bind(['--workflow-skills', '--target', root, '--write']);
    const first = snapshot(root);
    const settings = JSON.parse(first['.claude/settings.json'] ?? '{}') as {
      model: string;
      hooks: { PreToolUse: { matcher: string }[]; SessionStart: unknown[] };
    };
    expect(settings.model).toBe('opus');
    expect(settings.hooks.SessionStart).toHaveLength(1);
    expect(settings.hooks.PreToolUse.map((group) => group.matcher)).toEqual([
      'Bash',
      'Bash',
      'Edit|Write',
    ]);
    const codex = JSON.parse(first['.codex/hooks.json'] ?? '{}') as {
      hooks: { PostToolUse: unknown[]; PreToolUse: unknown[] };
    };
    expect(codex.hooks.PostToolUse).toHaveLength(1);
    expect(codex.hooks.PreToolUse).toHaveLength(2);
    expect(first['.claude/skills/user-skill/SKILL.md']).toBe(USER_SKILL);
    expect(first['.agents/skills/user-skill/SKILL.md']).toBe(USER_SKILL);

    const second = await bind(['--workflow-skills', '--target', root, '--write']);
    expect(JSON.parse(second.stdout)).toMatchObject({ written: [] });
    expect(snapshot(root)).toEqual(first);
  });

  it('reports the plan without --write and writes nothing', async () => {
    const root = adopter();
    const before = snapshot(root);
    const result = await bind(['--workflow-skills', '--target', root]);
    expect(result.exit).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      plan: { skills: SKILLS, pinned_version: '2.7.0' },
    });
    expect(snapshot(root)).toEqual(before);
  });

  it.each([
    [
      'a same-name skill under .codex/skills',
      (root: string) => put(root, '.codex/skills/devai-campaign/SKILL.md', USER_SKILL),
      'WORKFLOW_SKILL_DUPLICATE',
    ],
    [
      'a pin older than the workflow schema floor',
      (root: string) =>
        put(
          root,
          '.devai/config/project.json',
          `${JSON.stringify({ schemaVersion: '1.0.0', devai_version: '2.6.2' })}\n`,
        ),
      'WORKFLOW_SKILL_SCHEMA_UNSUPPORTED',
    ],
    [
      'an unparsable .claude/settings.json',
      (root: string) => put(root, '.claude/settings.json', '{ "hooks": '),
      'WORKFLOW_HOOKS_SETTINGS_INVALID',
    ],
    [
      'an absent authority policy',
      (root: string) => rmSync(join(root, '.devai/config/authority-policy.json')),
      'WORKFLOW_HOOKS_INPUT_MISSING',
    ],
  ])('refuses %s and writes nothing', async (_label, arrange, code) => {
    const root = adopter();
    arrange(root);
    const before = snapshot(root);
    const result = await bind(['--workflow-skills', '--target', root, '--write']);
    expect(result.exit).not.toBe(0);
    expect(result.stderr).toContain(code);
    expect(snapshot(root)).toEqual(before);
  });

  it('refuses to overwrite an installed skill file edited since the bind', async () => {
    const root = adopter();
    await bind(['--workflow-skills', '--target', root, '--write']);
    put(root, '.agents/skills/devai-campaign/SKILL.md', 'edited by hand\n');
    const before = snapshot(root);
    const result = await bind(['--workflow-skills', '--target', root, '--write']);
    expect(result.stderr).toContain('WORKFLOW_SKILL_DRIFT');
    expect(snapshot(root)).toEqual(before);
  });

  it('is exclusive with the other binding selectors', async () => {
    const root = adopter();
    const result = await bind(['--workflow-skills', '--constitution', '--target', root]);
    expect(result.stderr).toContain('mutually exclusive');
  });
});

describe('workflow-skills writes under the production broker', () => {
  const originalArgv = [...process.argv];
  const originalStdout = process.stdout.write;
  let entries: readonly RegistryEntry[];

  beforeAll(async () => {
    process.argv = [process.execPath, 'devai', '--help'];
    process.stdout.write = (() => true) as typeof process.stdout.write;
    await import('../../src/bin.js');
    entries = getFullRegistry();
    process.stdout.write = originalStdout;
    process.argv = [...originalArgv];
  });

  afterAll(() => {
    process.stdout.write = originalStdout;
    process.argv = [...originalArgv];
  });

  it.each(['init bind', 'init upgrade'])('admits every planned write for %s', (action) => {
    const root = adopter();
    put(
      root,
      '.devai/pin/constitution.md',
      readFileSync(join(ROOT, 'law/constitution.md'), 'utf8'),
    );
    mkdirSync(join(root, '.devai/state'), { recursive: true });
    const plan = planWorkflowSkillsBind(root, '2.7.0');
    const entry = entries.find((candidate) => candidate.name === action);
    if (entry === undefined) throw new Error(`missing action ${action}`);
    const host = createAuthorityHostBroker({
      entry,
      entries,
      argv: [process.execPath, 'devai', ...action.split(' '), '--as-role', 'architect', '--write'],
      role: 'architect',
      declaration: { as_role: 'architect' },
      repository_root: root,
      package_version: resolveCliVersion(),
      bootstrap_policy: true,
    });
    try {
      runWithAuthorityHostEffects(host.scope, () => writeWorkflowSkillsPlan(root, plan));
    } finally {
      host.dispose();
    }
    for (const change of plan.changed) {
      expect(existsSync(join(root, change.path)), change.path).toBe(true);
    }
  });
});
