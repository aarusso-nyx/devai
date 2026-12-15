import { createHash } from 'node:crypto';
const digest = s => createHash('sha256').update(s, 'utf8').digest('hex');
const hex = (s, lengths) => typeof s === 'string' && lengths.some(n => new RegExp(`^[a-f0-9]{${n}}$`).test(s));
const id = s => { if (typeof s !== 'string' || !s || Buffer.byteLength(s) > 1024) throw Error('invalid'); return digest(s); };
const roles = new Set(['owned', 'prerequisite', 'partitioned-out']);
const dispositions = new Set(['executed', 'reused', 'aborted', 'blocked-environment', 'partitioned-out']);
const outcomes = new Set(['PASS', 'FAIL', 'SKIPPED', 'BLOCKED']);
// Rejects rather than guessing unknown runner values. The caller must catch errors without printing them.
export function project(report, side, candidate, base) {
 if (!['include','exclude'].includes(side) || !hex(candidate,[40,64]) || !hex(base,[40,64])) throw Error('invalid');
 const p = report?.plan, part = report?.partition, ex = report?.execution;
 if (p?.repository?.commit !== candidate || p?.baseCommit !== base || !hex(p?.descriptorDigest,[64]) || !hex(p?.taskPolicyDigest,[64]) || part?.mode !== side || !Array.isArray(p?.tasks) || !Array.isArray(part?.nodes) || !Array.isArray(ex) || p.tasks.length < 1 || p.tasks.length > 10000 || ex.length !== p.tasks.length || part.nodes.length > p.tasks.length) throw Error('invalid');
 const ids = p.tasks.map(t => id(t?.nodeId));
 const nodes = part.nodes.map(id);
 if (new Set(ids).size !== ids.length || new Set(nodes).size !== nodes.length || nodes.some(n => !ids.includes(n))) throw Error('invalid');
 const execution = ex.map((e,i) => {
  if (id(e?.nodeId) !== ids[i] || !roles.has(e?.partition) || !dispositions.has(e?.disposition) || !outcomes.has(e?.outcome)) throw Error('invalid');
  if (e.partition === 'partitioned-out' && (e.disposition !== 'partitioned-out' || e.outcome !== 'SKIPPED' || e.reason !== 'partitioned-out')) throw Error('invalid');
  if (e.partition !== 'partitioned-out' && e.disposition === 'partitioned-out') throw Error('invalid');
  return {nodeId:ids[i], partition:e.partition, disposition:e.disposition, outcome:e.outcome, reason:e.partition === 'partitioned-out' ? 'partitioned-out' : 'withheld'};
 });
 return {plan:{repository:{commit:candidate},baseCommit:base,descriptorDigest:p.descriptorDigest,taskPolicyDigest:p.taskPolicyDigest,tasks:ids.map(nodeId=>({nodeId}))},partition:{mode:side,nodes},execution};
}
// No reporter-to-run binding has been proven. Never claim diagnostic availability.
export function unavailable() { return {schemaVersion:1, diagnostic:'diagnostic-unavailable'}; }
