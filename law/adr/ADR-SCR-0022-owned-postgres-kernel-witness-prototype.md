---
id: ADR-SCR-0022
title: Prototype gate for an owned PostgreSQL kernel witness
type: adr
status: proposed
date: 2026-10-19
authority: Architect
supersedes: []
provenance:
  - ADR-SCR-0020
  - ADR-SCR-0021
affected_rules:
  - docs/dev/security/native-owned-postgres-prototype.md
inspector_acceptance:
  - IA-001 -- Kernel birth/exec/descriptor coverage begins before the first candidate instruction and includes every descendant; polling is insufficient.
  - IA-002 -- Actual kernel-consumed pointer inputs remain bound against concurrent mutation; tracing or notification alone is insufficient.
  - IA-003 -- The unchanged Node/Vitest/pg workload completes with genuine I/O and no blocked-syscall deadlock, semantic substitution or invented result.
  - IA-004 -- Unsupported runtime, profile, image, kernel feature or incomplete witness retains the existing refusal and no standing.
---

# Prototype gate for an owned PostgreSQL kernel witness

## Status

Proposed v5 contract for a separate service-backend repair, potentially DEVAI 2.6.5. Maintainer-authorized design under DETRAN R-0041 OD-C4-009; this is neither an accepted backend contract nor implementation, activation, integration or release evidence. DEVAI 2.6.4 remains restricted to its separately reviewed reporter/link and canonical-config preparation repairs; this prototype does not join that release. Existing ADR-SCR-0020, strict refusals, candidate catalogue and authority boundaries remain unchanged.

## Context

The current provider's service selector deliberately refuses every profile, its package backend catalogue has no active record, and its admitted Linux supervisor refuses incomplete process-creation/descriptor witness. Its diagnostic executor explicitly supplies zero origin. An older host-native provisioner and declarative translation witness do not discharge the accepted same-Linux contract.

DETRAN's unchanged EST 21, OPS-queue 8, OPS-perf 3 and PORTAL 3 populations require actual PostgreSQL/PostGIS fixtures, roles, SQL transactions and terminal cleanup. EST invokes the real seed script twice; performance includes actual Supertest loopback HTTP and approved latency/throughput assertions. A precursor receipt, host database URL or passing ordinary CI cannot supply native service custody.

The only affected rule subject is the prototype packet. Production selector/supervisor paths are read-only context, not affected rules or grants. The exact proposed source/test allocation in the packet needs its own later maintainer task, ADR index/census updates and official checks before tracking/implementation. No authority extension, policy, schema, public API or runtime admission changes here.

## Proposed decision

First build and independently attack a small package-owned Linux kernel-witness prototype, with no admitted adopter execution or backend activation. Its purpose is to establish whether the full ADR-SCR-0020 requirements can be met for the exact Node 24.20.0/Vitest/pg/script graph. Do not replace those requirements with a weaker reference to observed process membership, strace output, a successful child or a supplied provenance flag.

K0/K1 choose only native aarch64 on the observed 7.0.14-linuxkit guest, a fixed immutable gcc 14.3.0-bookworm arm64 manifest verified from remote registry metadata, a finite container budget and the PTRACE_TRACEME bootstrap route with three temporary credential-drop caps and all three roles at UID/GID 1000 with zero retained capabilities. Trusted manager/tracer remain non-dumpable, candidate dumpability is explicitly enabled for pre-exec setup only after final credential drop; exec recomputes the new mm state, so readable nonprivileged binaries/interpreter and actual bound postexec access are separate mandatory witnesses, never a remote PR_GET_DUMPABLE claim. Later candidate control calls remain restricted by a closed filter; same-UID access and actual executable-FD identity remain target-kernel proof obligations, never a reason to add SYS_PTRACE. Tracer subreaper and separately attributed manager waits preserve actual orphan-reap custody when the tracer dies. The packet requires attach-before-start framed custody, manager-owned output handles before UID drop, finite candidate mutation/signal/resource/scheduler denials, and a private manifest without auto-execution; future workspace wiring remains separately owned and reviewed. No runtime, layer pull, compiler or container execution is authorized by this documentation step. Compiler/libc/binary/filter plus Yama/LSM/dumpability/pidfd inventories and encoded event budgets are explicit blockers until separately reviewed artifact preparation, never placeholders treated as completed evidence. Use the C17 tracer only after those conditions are met. Trace before the first candidate instruction, with syscall-entry/exit and fork/vfork/clone/exec/exit events, fail-closed tracer death and independent process/descriptor ledger. `ptrace` is a mechanism to test, not a sufficient security proof. Pointer-bearing inputs require an explicit immutable kernel-consumption mechanism; syscall observation and seccomp notification continuation do not provide one. Blocking calls, shared file tables/address spaces, nested input/output structures, asynchronous kernel writers and signal/restart behavior are mandatory attack obligations. A toy program passing is insufficient; unknown required behavior remains refused.

The [bounded design and prototype packet](../../docs/dev/security/native-owned-postgres-prototype.md) defines owners, private interfaces, exact exploratory tests, actual host inventory, artifact preparation and stop conditions. Only a later independently reviewed concrete interface may amend canonical policy/schema or remove any deliberate refusal. All other service profiles and unsupported platforms remain refused. No source is marked supported by this proposal.

## Consequences

The v5 packet preserves v3/v4 source/review bytes, defines full framed/raw/demultiplexed byte budgets and leaves incomplete entry/library-mapping or syscall-filter mechanisms as named blockers. It names driver-only cases honestly, and leaves namespace fault injection explicitly unexercised. No K0 execution is authorized by this document revision. K2–K5 are not authorized by K0/K1 results: they remain gated until the immutable kernel-consumed input proof is independently reviewed. K0/K1 raw records always declare diagnostic-zero-origin and standing:false, including positive cases.

The five non-database native tasks can proceed independently through their existing route; the four database obligations remain blocked until complete capability is demonstrated. There is no five-hour completion promise. If the prototype cannot prove immutable inputs and complete event/descriptor custody while executing the original workload, retain the blocker and produce the counterexample. Do not substitute mocks, skip cases, accept an ambient service or alter thresholds to complete the campaign.

No historical ADR, evidence bytes, sealed round, product behavior or permission changes here. Backend activation and a future release still require real packaged positive/hostile proofs, independent review and all official gates on the final candidate.
