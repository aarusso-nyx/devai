#!/usr/bin/env node
import { spawn } from 'node:child_process';
import {
  closeSync,
  lstatSync,
  mkdirSync,
  openSync,
  realpathSync,
  statSync,
  writeSync,
} from 'node:fs';
import { constants } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';

const [phase, base, directory, separator, ...command] = process.argv.slice(2);
const expected =
  phase === 'bind'
    ? [
        'node',
        '.devai/state/pr-bootstrap/cli/bin.js',
        'init',
        'bind',
        '--target',
        '.',
        '--as-role',
        'architect',
        '--write',
        '--format',
        'json',
      ]
    : phase === 'release'
      ? ['pnpm', 'run', 'release:pr-gate', '--', base]
      : [
          'node',
          '.devai/state/pr-bootstrap/cli/bin.js',
          'check',
          phase === 'preflight' ? '--preflight' : '--affected',
          '--run',
          '--base',
          base,
          ...(phase?.startsWith('affected-') ? [`--partition-${phase.slice(9)}`, 'test:cli'] : []),
          '--as-role',
          'inspector',
          '--write',
          '--format',
          'json',
        ];
const allowed = new Set(['bind', 'preflight', 'release', 'affected-include', 'affected-exclude']);
const refuse = () => {
  process.stderr.write('PARTITION_CAPTURE_REFUSED\n');
  process.exitCode = 1;
};
if (
  separator !== '--' ||
  JSON.stringify(command) !== JSON.stringify(expected) ||
  !allowed.has(phase) ||
  !/^[a-f0-9]{40}$/.test(base ?? '') ||
  !process.env.RUNNER_TEMP ||
  !directory ||
  dirname(resolve(directory)) !== resolve(process.env.RUNNER_TEMP)
) {
  refuse();
} else {
  try {
    // Use a newly created direct child of the resolved runner directory. This
    // prevents traversal through an attacker-selected intermediate symlink.
    // Same-user concurrent replacement is outside this path check's guarantees.
    const root = realpathSync(process.env.RUNNER_TEMP);
    const originalRoot = statSync(root);
    if (!originalRoot.isDirectory()) throw Error('REFUSED');
    const target = join(root, basename(resolve(directory)));
    mkdirSync(target, { mode: 0o700 });
    const created = lstatSync(target);
    const currentRoot = statSync(root);
    if (
      !created.isDirectory() ||
      created.mode & 0o077 ||
      (process.getuid && created.uid !== process.getuid()) ||
      currentRoot.dev !== originalRoot.dev ||
      currentRoot.ino !== originalRoot.ino
    )
      throw Error('REFUSED');
    const stdout = openSync(join(target, 'stdout'), 'wx', 0o600);
    let stderr;
    try {
      stderr = openSync(join(target, 'stderr'), 'wx', 0o600);
    } catch (error) {
      closeSync(stdout);
      throw error;
    }
    const args = command.slice(1);
    const child = spawn(phase === 'release' ? 'pnpm' : process.execPath, args, {
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const limit = 64 * 1024 * 1024;
    let failed = false;
    const kill = () => {
      failed = true;
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        /* already exited */
      }
    };
    const capture = (stream, fd) => {
      let count = 0;
      stream.on('data', (chunk) => {
        if (failed) return;
        count += chunk.length;
        if (count > limit) {
          kill();
          return;
        }
        try {
          let offset = 0;
          while (offset < chunk.length) {
            const written = writeSync(fd, chunk, offset, chunk.length - offset);
            if (written <= 0) throw Error('REFUSED');
            offset += written;
          }
        } catch {
          kill();
        }
      });
      stream.on('error', kill);
    };
    capture(child.stdout, stdout);
    capture(child.stderr, stderr);
    child.on('error', kill);
    child.on('close', (code, signal) => {
      closeSync(stdout);
      closeSync(stderr);
      const status = failed ? 1 : (code ?? 128 + (constants.signals[signal] ?? 0));
      process.stdout.write(`${JSON.stringify({ phase, status })}\n`);
      process.exitCode = status;
    });
  } catch {
    refuse();
  }
}
