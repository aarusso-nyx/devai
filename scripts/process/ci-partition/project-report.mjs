#!/usr/bin/env node
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { runnerReport } from '../../aggregate-gate-partitions.mjs';
import { verifyPath } from './integrated.mjs';
import { project } from './projection.mjs';

// The output is a bounded structural projection, not an attestation of hostile
// same-UID processes. This command must run in the same job as the check.
async function main() {
  const [side, reportPath, outputPath] = process.argv.slice(2);
  if (
    !['include', 'exclude'].includes(side) ||
    !reportPath ||
    !outputPath ||
    process.argv.length !== 5
  )
    throw Error('REFUSED');
  const stat = lstatSync(reportPath);
  if (!stat.isFile() || stat.size > 64 * 1024 * 1024) throw Error('REFUSED');
  const bytes = readFileSync(reportPath);
  if (bytes.length > 64 * 1024 * 1024) throw Error('REFUSED');
  let report;
  for (const line of bytes.toString('utf8').split('\n').reverse()) {
    if (!line.trim().startsWith('{')) continue;
    try {
      report = runnerReport(JSON.parse(line));
    } catch {
      continue;
    }
    if (report !== undefined) break;
  }
  if (!report) throw Error('REFUSED');
  const identity = await verifyPath({ manifest: '.devai/config/toolchain.json' });
  const value = project(report, side, identity.candidate, identity.base, identity.gitVersion);
  writeFileSync(outputPath, `${JSON.stringify(value)}\n`, { flag: 'wx', mode: 0o600 });
}
try {
  await main();
} catch {
  process.stderr.write('PARTITION_PROJECTION_REFUSED\n');
  process.exitCode = 1;
}
