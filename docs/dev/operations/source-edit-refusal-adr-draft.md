# Draft decision: source-edit request refusal boundary

Status: draft for review. This is not an accepted ADR, a registry entry, an
adapter, or authorization to edit an adopter checkout. No ADR number is
reserved. Baseline: locally available DEVAI `origin/main` at
`82ae9d9000d2ed71a7c38f4b3aa8f06bc2eabb2b` (package 2.8.0); refresh and
reconcile the upstream base before accepting or implementing this decision.

## Problem and existing authority

External editor and shell writes are outside the declared host-enforcement
boundary. ADR-AUT-0004 explains why an action cannot be presented as a
host-mediated write when no enforcing adapter exists. The policy compiler
derives class write verbs from registered action effects, workspace capability,
and subjects. Consequently a registry change can alter grants and extension
digests even when the intended implementation always refuses. A refusal result
must not be presented as a successful policy decision, an enforcement
attestation, or permission for the caller to write by other means.

## Proposed first increment

Define and independently review a host-facing request and response protocol
whose only supported outcome is `unsupported`. No accepted request performs a
filesystem mutation, creates a staging object, executes a process, sends a
network request, or claims a lease, a grant, or authenticated peer identity.
An invalid envelope may be rejected separately, but a valid envelope must not
become a write. The prototype is a bounded capability query with no invocation
identifier: it requests no effect, decision, receipt, approval, or replayable
authority. A future mutation request requires its own trusted, one-shot
invocation identifier and binding; a diagnostic result cannot supply one.
Do not log replacement contents. Report that host confinement and mutation
support are unavailable. Calling the endpoint must not infer a role from a
path, a manifest, caller claims, or a fixture.

The unregistered local diagnostic does not implement the authenticated broker
envisaged in phase 1 of the Architect contract. It is only a capability-query
sketch. A registered diagnostic may be considered separately, but it must not
be described as validating peer identity, consent, or the broker protocol.
Those claims require an independently reviewed host-owned channel and actual
authentication tests; the query's `unsupported` result cannot stand in for
that work.

Before registration, decide the exact action ID, subject and effect semantics
against the current action schema. In particular, a nominal write effect may
enter role-derived write sets; a read effect must not falsely describe a
future mutation or allow a mutable handler to reuse its authority. Review the
registry, generated views, core rules and every derived role set together.
No widening is implicit in this draft. ADR-AUT-0004's rationale against
inventing a host-mediated write action without an enforcement adapter remains
in force until an accepted decision explicitly addresses it. A diagnostic
read-only action and a future replacement action may need distinct IDs; this
is an unresolved design decision, not a grant.

## Future write-capable boundary

A separate accepted decision and independently qualified host must bind an
OS-verified peer and independently authenticated consent to one invocation,
role, repository and worktree identity, exact existing regular target, old
and replacement digests, expiry and actual installed policy sources. Its
trusted effect boundary must reject drift, aliases, ambiguous policy, stale
or replayed approvals, missing fencing and unsupported filesystem metadata.
It must use genuine conditional replacement or independently established
exclusive control of all writers and affected ancestors through final
validation and effect. Digest comparison followed by rename is not a
conditional replacement. Crash, cleanup, journal, durability and metadata
semantics need a reviewed platform contract; indeterminate results cannot be
retried or reported as success. These requirements do not establish that such
a host is feasible.

## Review and acceptance requirements

1. The registered entry, if approved, is exercised through the actual broker;
   tests do not substitute a subject or fake a grant. Prove that every valid
   request returns unsupported and does not open a target for writing, create
   a staging object, or touch any target or unrelated file. Reject malformed
   and oversized requests without leaking replacement bytes.
2. Compare all registry-generated views, role-derived action sets, policy
   materialization and extension digests before and after registration. Any
   changed grant needs explicit review and must not be concealed by a test
   update. Preserve existing assertions and gates.
3. Exercise the actual installed package in a disposable adopter with its
   pinned constitution and bound policy. Identify fixtures as synthetic; no
   fixture result is host qualification or production authority.
4. Independently review the protocol, the absence of side effects and the
   chosen effect and subject. Test unsupported and denial paths, including
   target, policy and binding drift. Do not claim peer authentication or
   consent validation until a real authenticated channel exists and is tested.
5. Keep all mutation, concurrency, fencing, metadata, recovery and host-bypass
   qualification for the separately designed write-capable action. No result
   from this increment establishes that those requirements pass.

## Delivery boundary

An accepted ADR, reviewed implementation and independent tests precede any
integration. Package release, adopter binding, real host qualification and
STYNX source edits are distinct subsequent decisions. This proposal does not
approve any of them.

## Proposed concrete registry split for review

Register at most a separate `source capability` diagnostic after this decision
is accepted. Its proposed contract is `read`, no capabilities, `subject.kind`
`none`, no write consent, planner `none`, boundary `none`, and no binding
requirement. It returns a capability report only, admits no target or replacement
bytes, and cannot share a handler, receipt or authority with a mutation. The
prototype under `source-edit-refusal-prototype/` is deliberately unregistered
and has no CLI or host transport. Its only accepted request is the exact UTF-8
byte sequence `{"protocol":"source-replacement-capability-v1"}`. All other
bytes, including duplicate JSON keys, escaped alternatives, and otherwise valid
JSON with whitespace, are invalid. This deliberately narrow experimental
encoding is not a proposed general JSON parser or production transport. The production action must use the standard
action envelope and the registered handler, subject to independent acceptance.
The current write-set derivation excludes read entries; nevertheless, before
acceptance compare the actual generated views, core rules, all role-derived
sets, and materialized extension bytes and digests against an unchanged
baseline. A bounded synthetic before/after comparison at
`/Volumes/Development/.codex/artifacts/devai/source-capability-comparison-20261027/REPORT.md`
found unchanged derived action sets and equal materialized bytes for its fixed
fixture; it also found expected CLI and effects view changes. Its fixture
issuer, permissive validator, linked dependencies and single synthetic adopter
are not a clean installed-package test or exhaustive evidence. Repeat and
independently review the comparison on the accepted candidate and actual
adopter before relying on it. It must report `unsupported`, never an
allow or a host-enforcement attestation.

The current registry validator requires every `read` contract to have subject,
planner and boundary `none`, no write consent and no binding requirement; it
also requires independent acceptance. This is a metadata coherence check, not
proof that a handler has no effects or that a caller is authenticated. The
synthetic comparison has no registered handler, and generator success does not
show that a production command is routed or runnable. Before acceptance, test
the complete command registration and normal action-envelope output through
the installed package, and assess the handler's transitive effects separately.
An unsupported capability payload must be distinguishable from authorization
or a successful replacement even if the diagnostic action itself completes
successfully.

Future mutation would use distinct per-role IDs `source replace owner`,
`source replace architect`, `source replace inspector`, and `source replace
engineer`, each with a human subject containing only that role, `local-write`,
write consent, exact-plan and a new trusted source-replacement boundary with
final reverification; Auditor has no entry. Filesystem capabilities must be
limited by the actual canonical target and protected-path policy, and the
exact target kinds and adapter schema require a further accepted ADR. Do not
register these entries until the host adapter, effect fencing, policy and
independent qualification have been designed and accepted. Their inclusion
in registry-derived class action sets is intentional and must be explicitly
reviewed, including materialization changes and adopter rebinds. This is a
candidate contract for review, not an existing authorization.
