// Independent review of the proposed partition workflow and its enforcement.
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { parseDocument } from 'yaml';

const root = resolve(import.meta.dirname, '../..');
const { checkWorkflowTree } = await import(
  pathToFileURL(join(root, 'scripts/check-workflows.mjs')).href
);
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((path) => rmSync(path, { recursive: true, force: true })));
function fixture() {
  const path = mkdtempSync(join(tmpdir(), 'partition-workflow-'));
  roots.push(path);
  cpSync(join(root, '.github/workflows'), join(path, '.github/workflows'), { recursive: true });
  cpSync(join(root, '.github/actions'), join(path, '.github/actions'), { recursive: true });
  for (const file of ['.devai/config/toolchain.json', 'law/policy/credential-requirements.json']) {
    mkdirSync(join(path, file, '..'), { recursive: true });
    writeFileSync(join(path, file), readFileSync(join(root, file)));
  }
  return path;
}
function mutate(edit: (doc: ReturnType<typeof parseDocument>) => void) {
  const path = fixture(),
    file = join(path, '.github/workflows/pull-request-checks.yml');
  const document = parseDocument(readFileSync(file, 'utf8'));
  edit(document);
  writeFileSync(file, String(document));
  return checkWorkflowTree(path).findings.filter(
    (finding: { file: string }) => finding.file === 'pull-request-checks.yml',
  );
}

describe('partition workflow Inspector review', () => {
  it('accepts the current unmutated checker candidate', () => {
    const findings = checkWorkflowTree(fixture()).findings.filter(
      (finding: { file: string }) => finding.file === 'pull-request-checks.yml',
    );
    expect(findings).toEqual([]);
  });
  for (const job of ['gate-cli', 'gate-rest']) {
    for (const variant of [
      'missing-provision',
      'missing-verify',
      'optional-verify',
      'wrong-git',
      'leak-stdout',
      'hide-failure',
      'raw-upload',
    ]) {
      it(`rejects ${variant} in ${job}`, () => {
        const findings = mutate((doc) => {
          const steps = doc.getIn(['jobs', job, 'steps'], true) as {
            items: Array<{
              get: (key: string) => unknown;
              set: (key: string, value: unknown) => void;
            }>;
          };
          const find = (id: string) => steps.items.find((step) => step.get('id') === id);
          const provision = find('provision-git'),
            verify = find('verify-git'),
            affected = find('affected');
          if (!provision || !verify || !affected) throw Error('missing candidate step');
          if (variant === 'missing-provision') provision.set('run', 'true');
          if (variant === 'missing-verify') verify.set('run', 'true');
          if (variant === 'optional-verify') verify.set('continue-on-error', true);
          if (variant === 'wrong-git') verify.set('run', 'git --version');
          if (variant === 'leak-stdout')
            affected.set('run', String(affected.get('run')) + '\ncat "$private/stdout"');
          if (variant === 'hide-failure')
            affected.set('run', String(affected.get('run')).replace('exit "$status"', 'exit 0'));
          if (variant === 'raw-upload') {
            const upload = steps.items.find((step) =>
              String(step.get('uses')).startsWith('actions/upload-artifact@'),
            );
            if (!upload) throw Error('missing upload');
            upload.set('with', {
              name: `devai-gate-report-${job === 'gate-cli' ? 'cli' : 'rest'}`,
              path: '${{ runner.temp }}/devai-gate-private-cli/stdout',
            });
          }
        });
        expect(findings.map((finding: { code: string }) => finding.code)).toContain(
          'CI_PREFLIGHT_GATE_INVALID',
        );
      });
    }
  }
  it('requires preflight runner output to be captured privately', () => {
    const doc = parseDocument(
      readFileSync(join(root, '.github/workflows/pull-request-checks.yml'), 'utf8'),
    );
    for (const job of ['gate-cli', 'gate-rest']) {
      const steps = doc.getIn(['jobs', job, 'steps'], true) as {
        items: Array<{ get: (key: string) => unknown }>;
      };
      const preflight = steps.items.find((step) => step.get('id') === 'preflight');
      const run = String(preflight?.get('run'));
      expect(run).toContain('node scripts/process/ci-partition/capture-run.mjs preflight');
      expect(run).toContain('check --preflight --run');
    }
  });
});

const base = 'a'.repeat(40);
const cliPath = '.devai/state/pr-bootstrap/cli/bin.js';
const commands: Record<string, string[]> = {
  bind: [
    'node',
    cliPath,
    'init',
    'bind',
    '--target',
    '.',
    '--as-role',
    'architect',
    '--write',
    '--format',
    'json',
  ],
  preflight: [
    'node',
    cliPath,
    'check',
    '--preflight',
    '--run',
    '--base',
    base,
    '--as-role',
    'inspector',
    '--write',
    '--format',
    'json',
  ],
  'affected-include': [
    'node',
    cliPath,
    'check',
    '--affected',
    '--run',
    '--base',
    base,
    '--partition-include',
    'test:cli',
    '--as-role',
    'inspector',
    '--write',
    '--format',
    'json',
  ],
  'affected-exclude': [
    'node',
    cliPath,
    'check',
    '--affected',
    '--run',
    '--base',
    base,
    '--partition-exclude',
    'test:cli',
    '--as-role',
    'inspector',
    '--write',
    '--format',
    'json',
  ],
  release: ['pnpm', 'run', 'release:pr-gate', '--', base],
};
function captureFixture(code: string) {
  const path = mkdtempSync(join(tmpdir(), 'partition-capture-'));
  roots.push(path);
  const cli = join(path, cliPath),
    bin = join(path, 'bin');
  mkdirSync(join(cli, '..'), { recursive: true });
  mkdirSync(bin);
  writeFileSync(cli, code);
  const pnpm = join(bin, 'pnpm');
  writeFileSync(pnpm, `#!${process.execPath}\n${code}`);
  chmodSync(pnpm, 0o700);
  return { path, bin };
}
function runCapture(
  f: { path: string; bin: string },
  phase: string,
  cmd: string[],
  suppliedBase = base,
) {
  const directory = join(f.path, `private-${Math.random().toString(36).slice(2)}`);
  const result = spawnSync(
    process.execPath,
    [
      join(root, 'scripts/process/ci-partition/capture-run.mjs'),
      phase,
      suppliedBase,
      directory,
      '--',
      ...cmd,
    ],
    {
      cwd: f.path,
      env: { ...process.env, RUNNER_TEMP: f.path, PATH: `${f.bin}:${process.env.PATH}` },
      encoding: 'utf8',
      timeout: 30000,
    },
  );
  return { directory, result };
}
describe('capture wrapper phase contract', () => {
  for (const phase of Object.keys(commands)) {
    it(`runs the complete allowlisted ${phase} argument vector`, () => {
      const f = captureFixture('process.stdout.write(JSON.stringify(process.argv.slice(2)));');
      const { directory, result } = runCapture(f, phase, commands[phase]);
      expect(result.status).toBe(0);
      expect(JSON.parse(readFileSync(join(directory, 'stdout'), 'utf8'))).toEqual(
        commands[phase].slice(phase === 'release' ? 1 : 2),
      );
    });
  }
  it('refuses missing, reordered, extra, substituted, and injected arguments before creating capture files', () => {
    const f = captureFixture('process.exit(0)');
    const command = commands.preflight;
    const variants = [
      command.slice(0, -1),
      [...command, '--extra'],
      [command[0], command[1], command[3], command[2], ...command.slice(4)],
      ['sh', ...command.slice(1)],
      [...command.slice(0, -1), '::error::injected'],
    ];
    for (const args of variants) {
      const { directory, result } = runCapture(f, 'preflight', args);
      expect(result.status).not.toBe(0);
      expect(result.stdout + result.stderr).not.toContain('injected');
      expect(existsSync(directory)).toBe(false);
    }
    const { directory, result } = runCapture(f, 'preflight', command, `${base}\n::error::injected`);
    expect(result.status).not.toBe(0);
    expect(result.stdout + result.stderr).not.toContain('injected');
    expect(existsSync(directory)).toBe(false);
  });
  it('rejects output paths that escape the runner temporary directory', () => {
    const f = captureFixture('process.exit(0)');
    const outside = mkdtempSync(join(tmpdir(), 'capture-outside-'));
    roots.push(outside);
    const link = join(f.path, 'link');
    symlinkSync(outside, link);
    for (const directory of [
      join(f.path, '..', `escape-${Math.random().toString(36).slice(2)}`),
      join(link, 'escaped'),
    ]) {
      const result = spawnSync(
        process.execPath,
        [
          join(root, 'scripts/process/ci-partition/capture-run.mjs'),
          'preflight',
          base,
          directory,
          '--',
          ...commands.preflight,
        ],
        { cwd: f.path, env: { ...process.env, RUNNER_TEMP: f.path }, encoding: 'utf8' },
      );
      expect(result.status).not.toBe(0);
      expect(existsSync(directory)).toBe(false);
    }
  });
  it('preserves a failed exit while keeping hostile stdout and stderr private', () => {
    const marker = '::error::secret-output';
    const f = captureFixture(
      `process.stdout.write(${JSON.stringify(marker)}); process.stderr.write(${JSON.stringify(marker)}); process.exit(7);`,
    );
    const { directory, result } = runCapture(f, 'affected-include', commands['affected-include']);
    expect(result.status).toBe(7);
    expect(result.stdout + result.stderr).not.toContain(marker);
    expect(readFileSync(join(directory, 'stdout'), 'utf8')).toBe(marker);
    expect(readFileSync(join(directory, 'stderr'), 'utf8')).toBe(marker);
  });
  it('reports a child signal as a nonzero result', () => {
    const f = captureFixture("process.kill(process.pid, 'SIGTERM')");
    const { result } = runCapture(f, 'preflight', commands.preflight);
    expect(result.status).toBe(143);
    expect(JSON.parse(result.stdout).status).toBe(143);
  });
  it('refuses output beyond its capture limit without printing the content', () => {
    const f = captureFixture('process.stdout.write(Buffer.alloc(65 * 1024 * 1024, 88))');
    const { result } = runCapture(f, 'preflight', commands.preflight);
    expect(result.status).not.toBe(0);
    expect(result.stdout).not.toContain('XXXXXXXX');
    expect(result.stderr).not.toContain('XXXXXXXX');
  }, 60000);
});
