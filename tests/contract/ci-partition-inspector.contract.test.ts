// Inspector adversarial checks for the proposed, not yet integrated, partition projection.
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../..');
const { project } = await import(
  pathToFileURL(resolve(root, 'scripts/process/ci-partition/projection.mjs')).href
);
const { aggregateGatePartitions } = await import(
  pathToFileURL(resolve(root, 'scripts/aggregate-gate-partitions.mjs')).href
);
const candidate = 'a'.repeat(40),
  base = 'b'.repeat(40),
  version = 'git version 2.47.3';
const marker = '::error::sensitive-untrusted-value';
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
function report(side: 'include' | 'exclude') {
  const owned = side === 'include';
  return {
    plan: {
      repository: { commit: candidate },
      baseCommit: base,
      descriptorDigest: 'c'.repeat(64),
      taskPolicyDigest: 'd'.repeat(64),
      tasks: [{ nodeId: marker }],
    },
    partition: { mode: side, nodes: [marker] },
    execution: [
      {
        nodeId: marker,
        partition: owned ? 'owned' : 'partitioned-out',
        disposition: owned ? 'executed' : 'partitioned-out',
        outcome: owned ? 'PASS' : 'SKIPPED',
        reason: owned ? marker : 'partitioned-out',
      },
    ],
    stderr: marker,
  };
}
function projected(side: 'include' | 'exclude') {
  return project(report(side), side, candidate, base, version);
}
function aggregate(include: unknown, exclude: unknown) {
  return aggregateGatePartitions({
    include,
    exclude,
    includeResult: 'success',
    excludeResult: 'success',
  });
}

describe('partition projection inspector cases', () => {
  it('preserves coverage while excluding arbitrary text', () => {
    const include = projected('include'),
      exclude = projected('exclude');
    expect(include.plan.tasks[0].nodeId).toBe(hash(marker));
    expect(JSON.stringify([include, exclude])).not.toContain(marker);
    expect(aggregate(include, exclude)).toEqual({ ok: true, findings: [] });
  });
  it('rejects mismatched identities and malformed runner entries', () => {
    expect(() => project(report('include'), 'include', 'f'.repeat(40), base, version)).toThrow();
    expect(() =>
      project(report('include'), 'include', candidate, base, 'git version 9.9.9'),
    ).toThrow();
    const invalid = report('exclude');
    invalid.execution[0].outcome = 'PASS';
    expect(() => project(invalid, 'exclude', candidate, base, version)).toThrow();
  });
  it('retains policy mismatch, ownership, outcome, and version refusals without leaking input', () => {
    const include = projected('include'),
      exclude = projected('exclude');
    const policy = structuredClone(exclude);
    policy.plan.taskPolicyDigest = 'e'.repeat(64);
    const twice = structuredClone(exclude);
    twice.execution[0].partition = 'owned';
    twice.execution[0].disposition = 'executed';
    twice.execution[0].outcome = 'PASS';
    const wrongVersion = structuredClone(exclude);
    wrongVersion.gitVersion = 'git version 0.0.0';
    for (const changed of [policy, twice, wrongVersion]) {
      const result = aggregate(include, changed);
      expect(result.ok).toBe(false);
      expect(JSON.stringify(result)).not.toContain(marker);
    }
    const failed = structuredClone(include);
    failed.execution[0].outcome = 'FAIL';
    failed.execution[0].reason = marker;
    const result = aggregate(failed, exclude);
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain(marker);
  });
});

describe('strict projection command line', () => {
  function invoke(include: unknown, exclude: unknown) {
    const directory = mkdtempSync(resolve(tmpdir(), 'partition-inspector-'));
    try {
      const left = resolve(directory, 'include.json'),
        right = resolve(directory, 'exclude.json');
      writeFileSync(left, typeof include === 'string' ? include : JSON.stringify(include));
      writeFileSync(right, typeof exclude === 'string' ? exclude : JSON.stringify(exclude));
      return spawnSync(
        process.execPath,
        [
          resolve(root, 'scripts/aggregate-gate-partitions.mjs'),
          '--include-report',
          left,
          '--exclude-report',
          right,
          '--include-result',
          'success',
          '--exclude-result',
          'success',
          '--require-projection',
          'true',
        ],
        { encoding: 'utf8' },
      );
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }
  it('accepts matching verified projection and refuses downgrade of both or either side', () => {
    const include = projected('include'),
      exclude = projected('exclude');
    expect(invoke(include, exclude).status).toBe(0);
    const noInclude = structuredClone(include);
    delete noInclude.projectionSchema;
    delete noInclude.gitVersion;
    const noExclude = structuredClone(exclude);
    delete noExclude.projectionSchema;
    delete noExclude.gitVersion;
    for (const [left, right] of [
      [noInclude, noExclude],
      [noInclude, exclude],
      [include, noExclude],
    ]) {
      const result = invoke(left, right);
      expect(result.status).toBe(1);
      expect(result.stdout + result.stderr).not.toContain(marker);
    }
  });
  it('refuses malformed input, incorrect versions, policy mismatch and ownership failures safely', () => {
    const include = projected('include'),
      exclude = projected('exclude');
    const mismatch = structuredClone(exclude);
    mismatch.gitVersion = 'git version 0.0.0';
    const policy = structuredClone(exclude);
    policy.plan.taskPolicyDigest = 'e'.repeat(64);
    const twice = structuredClone(exclude);
    twice.execution[0].partition = 'owned';
    twice.execution[0].disposition = 'executed';
    twice.execution[0].outcome = 'PASS';
    const absent = structuredClone(include);
    absent.execution[0].partition = 'prerequisite';
    const failed = structuredClone(include);
    failed.execution[0].outcome = 'FAIL';
    failed.execution[0].reason = marker;
    const malformed = `${marker}\n{malformed ${marker}`;
    const forgedLeft = structuredClone(include),
      forgedRight = structuredClone(exclude);
    for (const forged of [forgedLeft, forgedRight]) {
      forged.plan.tasks[0].nodeId = marker;
      forged.execution[0].nodeId = marker;
      forged.partition.nodes[0] = marker;
    }
    for (const [left, right] of [
      [malformed, exclude],
      [forgedLeft, forgedRight],
      [include, mismatch],
      [include, policy],
      [include, twice],
      [absent, exclude],
      [failed, exclude],
    ]) {
      const result = invoke(left, right);
      expect(result.status).toBe(1);
      expect(result.stdout + result.stderr).not.toContain(marker);
    }
  });
});
