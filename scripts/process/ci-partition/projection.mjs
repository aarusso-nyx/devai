import { createHash } from 'node:crypto';
const digest = (s) => createHash('sha256').update(s, 'utf8').digest('hex');
const hex = (s, lengths) =>
  typeof s === 'string' && lengths.some((n) => new RegExp(`^[a-f0-9]{${n}}$`).test(s));
const id = (s) => {
  if (typeof s !== 'string' || !s || Buffer.byteLength(s) > 1024) throw Error('invalid');
  return digest(s);
};
const roles = new Set(['owned', 'prerequisite', 'partitioned-out']);
const dispositions = new Set([
  'executed',
  'reused',
  'aborted',
  'blocked-environment',
  'partitioned-out',
]);
const outcomes = new Set(['PASS', 'FAIL', 'SKIPPED', 'BLOCKED', 'ABORTED', 'TIMEOUT', 'KILLED']);
// Rejects rather than guessing unknown runner values. The caller must catch errors without printing them.
export function project(report, side, candidate, base, gitVersion) {
  if (
    gitVersion !== 'git version 2.47.3' ||
    !['include', 'exclude'].includes(side) ||
    !hex(candidate, [40, 64]) ||
    !hex(base, [40, 64])
  )
    throw Error('invalid');
  const p = report?.plan,
    part = report?.partition,
    ex = report?.execution;
  if (
    p?.repository?.commit !== candidate ||
    p?.baseCommit !== base ||
    !hex(p?.descriptorDigest, [64]) ||
    !hex(p?.taskPolicyDigest, [64]) ||
    part?.mode !== side ||
    !Array.isArray(p?.tasks) ||
    !Array.isArray(part?.nodes) ||
    !Array.isArray(ex) ||
    p.tasks.length < 1 ||
    p.tasks.length > 10000 ||
    ex.length !== p.tasks.length ||
    part.nodes.length > 10000
  )
    throw Error('invalid');
  const ids = p.tasks.map((t) => id(t?.nodeId));
  const nodes = part.nodes.map(id);
  if (new Set(ids).size !== ids.length || new Set(nodes).size !== nodes.length)
    throw Error('invalid');
  const execution = ex.map((e, i) => {
    if (
      id(e?.nodeId) !== ids[i] ||
      !roles.has(e?.partition) ||
      !dispositions.has(e?.disposition) ||
      !outcomes.has(e?.outcome)
    )
      throw Error('invalid');
    if (
      e.partition === 'partitioned-out' &&
      (e.disposition !== 'partitioned-out' ||
        e.outcome !== 'SKIPPED' ||
        e.reason !== 'partitioned-out')
    )
      throw Error('invalid');
    if (e.partition !== 'partitioned-out' && e.disposition === 'partitioned-out')
      throw Error('invalid');
    return {
      nodeId: ids[i],
      partition: e.partition,
      disposition: e.disposition,
      outcome: e.outcome,
      reason: e.partition === 'partitioned-out' ? 'partitioned-out' : 'withheld',
    };
  });
  return {
    projectionSchema: 'devai-partition-v1',
    gitVersion,
    plan: {
      repository: { commit: candidate },
      baseCommit: base,
      descriptorDigest: p.descriptorDigest,
      taskPolicyDigest: p.taskPolicyDigest,
      tasks: ids.map((nodeId) => ({ nodeId })),
    },
    partition: { mode: side, nodes },
    execution,
  };
}
// No reporter-to-run binding has been proven. Never claim diagnostic availability.
export function unavailable() {
  return { schemaVersion: 1, diagnostic: 'diagnostic-unavailable' };
}

// Strictly validate the complete wire shape before the aggregate consumes it.
// Reject extra properties as well as malformed values: an artifact is public
// output, so even unused arbitrary fields can disclose untrusted data.
export function isProjectedReport(value, side) {
  const exact = (v, keys) =>
    v !== null &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    Object.keys(v).length === keys.length &&
    keys.every((key) => Object.hasOwn(v, key));
  const hash = (v) => hex(v, [64]);
  if (
    !['include', 'exclude'].includes(side) ||
    !exact(value, ['projectionSchema', 'gitVersion', 'plan', 'partition', 'execution']) ||
    value.projectionSchema !== 'devai-partition-v1' ||
    value.gitVersion !== 'git version 2.47.3' ||
    !exact(value.plan, [
      'repository',
      'baseCommit',
      'descriptorDigest',
      'taskPolicyDigest',
      'tasks',
    ]) ||
    !exact(value.plan.repository, ['commit']) ||
    !hex(value.plan.repository.commit, [40, 64]) ||
    !hex(value.plan.baseCommit, [40, 64]) ||
    !hash(value.plan.descriptorDigest) ||
    !hash(value.plan.taskPolicyDigest) ||
    !exact(value.partition, ['mode', 'nodes']) ||
    value.partition.mode !== side ||
    !Array.isArray(value.plan.tasks) ||
    value.plan.tasks.length < 1 ||
    value.plan.tasks.length > 10000 ||
    !Array.isArray(value.partition.nodes) ||
    value.partition.nodes.length > 10000 ||
    !Array.isArray(value.execution) ||
    value.execution.length !== value.plan.tasks.length
  )
    return false;
  const tasks = value.plan.tasks;
  const nodes = value.partition.nodes;
  if (
    !tasks.every((t) => exact(t, ['nodeId']) && hash(t.nodeId)) ||
    !nodes.every(hash) ||
    new Set(tasks.map((t) => t.nodeId)).size !== tasks.length ||
    new Set(nodes).size !== nodes.length
  )
    return false;
  return value.execution.every((e, i) => {
    if (
      !exact(e, ['nodeId', 'partition', 'disposition', 'outcome', 'reason']) ||
      e.nodeId !== tasks[i].nodeId ||
      !roles.has(e.partition) ||
      !dispositions.has(e.disposition) ||
      !outcomes.has(e.outcome)
    )
      return false;
    if (e.partition === 'partitioned-out') {
      return (
        e.disposition === 'partitioned-out' &&
        e.outcome === 'SKIPPED' &&
        e.reason === 'partitioned-out'
      );
    }
    return e.disposition !== 'partitioned-out' && e.reason === 'withheld';
  });
}
