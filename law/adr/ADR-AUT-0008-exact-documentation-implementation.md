---
id: ADR-AUT-0008
title: Exact documentation implementation core specialization
type: adr
status: proposed
date: 2026-10-25
authority: Architect
supersedes: []
provenance:
  - law/constitution.md Article 6
  - law/constitution.md Article 10
  - law/adr/ADR-AUT-0003-governed-adopter-path-authority.md
  - law/adr/ADR-AUT-0004-class-write-verbs-for-adopter-path-authority.md
  - Owner instruction on 2026-10-25 to prepare the upstream correction
affected_rules:
  - law/constitution.md
  - law/schemas/adopter-policy.schema.json
  - packages/authority/src/documentation-implementation.ts
  - packages/authority/src/runtime/policy-loader.ts
  - packages/cli/src/services/adopter-policy-binding.ts
  - packages/cli/src/services/write-scope/index.ts
  - packages/spec/src/translation-validation/path-authority.ts
inspector_acceptance:
  - IA-001 -- Current constitution 1.1.0 and adopter pin 1.0.2 refuse a specialization block; changing only a version string or digest never activates it.
  - IA-002 -- A disposable installed candidate admits only the exact proposed constitution digest and actual package provenance through registered binding, without an environment switch or test-only authorization bypass.
  - IA-003 -- Globs, directories, traversal, absolute paths, duplicate paths, unsupported extensions, and protected documentation, test, or specification paths are refused before materialization.
  - IA-004 -- Only listed executable implementation files route to Engineer; unlisted documentation remains Architect and test authority including the existing focused-regression rule is preserved.
  - IA-005 -- Missing, stale, forged, or cross-repository source, constitution, package, compiled digest, or receipt provenance fails closed across all authority consumers.
  - IA-006 -- A failed or interrupted bind cannot expose preliminary authorization; ordinary writes require complete registered materialization and coherent receipt provenance.
  - IA-007 -- Broker, write scope, Doctor, release policy, frames, mutation validation, and verification effect inference agree on the same validated specialization or refuse missing context.
---

# Exact documentation implementation core specialization

## Status

Proposed only. The Owner approved **preparation** with the answer “Prepare the
upstream correction”. This does not accept the constitutional amendment, adopt
it in STYNX, authorize publication, or grant any currently pinned adopter new
write authority. The local source and installed-artifact preparation have now passed the bounded checks described below; amendment acceptance and publication remain separate.

## Context

Article 6 routes `docs/` to Architect while Article 10 forbids Architect from
writing implementation code. STYNX has five existing implementation files in
that prefix: `docs/site/docusaurus.config.js`,
`docs/site/scripts/generate-api-reference.mjs`,
`docs/site/scripts/run-lighthouse.mjs`, `docs/site/scripts/sync-content.mjs`,
and `docs/site/scripts/verify-api-reference.mjs`. Their location does not make
implementation an Architect activity. An additive extension cannot shadow a
core row. Blanket Engineer ownership of `docs/` would transfer unrelated human
documentation and specifications and is not the requested correction.

The preparation baseline is commit
`2df84159caabf869b866fb2a05e5b06be83295fb`. Its constitution is 1.1.0; the STYNX
pin observed for this request is 1.0.2. Both must refuse the new specialization.

## Decision

Propose a package-defined core specialization, separate from additive root
extensions. An Architect-authored versioned adopter-policy source may declare
only `documentation_implementation: { files: [...] }`. Both this block and its
fields are closed. The list is nonempty, unique, finite, and contains exact
canonical repository-relative executable file paths under `docs/`. The shared
compiler enforces lexical grammar, supported source extensions, protected-class
exclusion, and overlap rules. It does not discover authority from file presence,
globs, an extension registry, or a caller-supplied role/precedence.

The candidate capability is `documentation-executable-core-v1`, bound to
provisional constitution version **1.1.1** and SHA-256
`0154457c8226658d5e669110666d2ee71407346fedd84d4cd13f4aed16cabede`.
This is an exact proposed artifact identity, not an accepted future version or
a minimum-version range. A disposable package containing the actual proposed
constitution, schema, and implementation may exercise positive enforcement.
Existing published or pinned constitutions, mismatched bytes, and arbitrary
external toggles do not enable it. Publication and adopter binding outside the
disposable qualification fixture require their own authority.

Materialize the list only through the registered adopter-policy bind. Compile
Engineer implementation rules as immutable core specialization at precedence
700, above the ordinary docs row at 650, with test routing preserved. There is
no Architect implementation permission, Owner bypass, or generic extension of
Engineer authority. Human documentation, README/AGENTS/CLAUDE files, architectural
specifications, schemas, blueprints, ADRs, and executable tests and test configurations
remain protected from this specialization. Existing focused-regression test
rights under constitution 1.1.0 are preserved, not expanded or removed.

The closed materialization receipt binds `capability_id`, `repository_id`,
`source_digest_sha256`, `constitution` with exact `version` and `digest_sha256`,
`framework_package` with actual `name` and `version`, `compiled_digest_sha256`,
and `rule_count`. The shared closed parser owns this receipt; a second schema
or a changed authority-rule vocabulary is unnecessary. Schema validation of an
adopter source is not proof of capability or materialization. Source and rule
provenance must resolve to the same complete registered binding. A preliminary
bind plan must not authorize ordinary writes.

All consumers use the same validated package-owned classifier context. Missing
repository context, stale source or pin, forged receipts, package mismatch,
or differing compiled rules refuse authorization. Frame/mutation validation
must receive verified context rather than independently infer a docs exception.
No policy path, receipt, package fixture, or declaration may serve as a generic
capability handle outside this closure.

## Consequences

The five motivating STYNX paths can be represented in an exact future adopter
policy without granting the entire directory to Engineer. This preparation does
not alter that adopter policy or pin. Local preparation now has actual installed
candidate evidence from the normal CLI build, offline pack with the official
parser, offline install and public installed release-host/bin matrix. The matrix
contains 70 logged steps ending PASS, not 70 independent test cases. It includes
all five selected writes, role/verb refusals, both unauthorized rename directions,
permitted endpoint combinations, stale/tampered/foreign provenance, removal and
installed-package tamper restoration. Installed dependencies remained unchanged;
final source custody errors were empty.

The disposable tarball is `@aarusso-nyx/devai@2.7.1`, SHA-256
`52c1f1347f95877aa678a21c5d225e17b857d81445ee2d528c58c88f23ea05f1`.
That existing manifest version is a local test identity, not a newly published
release. Source-mode consent checks passed 2/2, the final external test Program
has zero diagnostics, and default classifier compatibility passed 1/1. The
owning historical 410-case run had 409 passes and one proposed-law version
literal mismatch; its corrected affected case passed separately. No single
410-case all-green run is claimed. Historical pin tests use genuine older bytes
against the candidate receipt; they are pin-tamper refusals, not complete old
installed-binding campaigns.

These observations qualify the bounded prepared mechanism, not every final
integration or release gate. Inspector must integrate the external regression
fixtures and run the affected checks on final prepared bytes; catalogue freshness
and independent review remain required. Retain all earlier failures and their
repairs. No installed local pass grants a currently pinned adopter permission.

The existing assembler copies the canonical constitution into both packaged
law locations and packages the canonical schemas. No generated distribution is
hand-edited, no package version is presented as a published candidate release,
and no extra packaging path is needed merely to transport this source draft.

`law/adr/README.md` is generated by the public loop `renderDecisionIndex`
export under ADR-GOV-0021. It is distinct from `evidence render --kind decisions`,
which concatenates record bodies rather than producing the catalogue. Regenerate
the index through the established exported catalogue renderer, review and copy
its exact bytes, and rebind only the corresponding non-record SHA-256 entry in
`law/policy/adr-validation.json` and its dependent canonical entries-array digest.
Preserve all other exception entries and
fail-closed rules. Verify byte freshness with the existing catalogue tests. No
currently unbound repository is initialized merely to generate this projection.

## Alternatives Considered

- Give Engineer the whole docs prefix: rejected because it transfers human and
  architectural documentation beyond the exact implementation need.
- Permit Architect to write docs implementation: rejected because it contradicts
  Article 10 and weakens role separation.
- Reuse additive roots or accept a local toggle: rejected because the former
  cannot shadow core authority and the latter manufactures authorization.
- Leave an empty capability table forever: insufficient for a reviewable tested
  correction. Exact proposed artifact binding permits disposable positive tests
  without claiming amendment acceptance or adopter activation.

## Affected Rules

The canonical constitution and adopter-policy schema describe the proposed
specialization. Engineer owns compiler, binding, classifier, and enforcement
implementation; Inspector owns adversarial tests and installed-artifact proof.
Architect owns this law/schema design and its adopter documentation. Existing
law records are preserved. Acceptance, adoption, release classification,
publication, STYNX integration, formal DEVAI acceptance, and downstream DETRAN
or PORM acceptance remain separate decisions and evidence obligations.

## Inspector Adversarial Acceptance

The seven criteria already declared in this record remain the acceptance
requirements. Their repetition here satisfies the canonical ADR body contract;
it adds no permission and does not mark unfinished verification complete.

- IA-001 -- Current constitution 1.1.0 and adopter pin 1.0.2 refuse a specialization block; changing only a version string or digest never activates it.
- IA-002 -- A disposable installed candidate admits only the exact proposed constitution digest and actual package provenance through registered binding, without an environment switch or test-only authorization bypass.
- IA-003 -- Globs, directories, traversal, absolute paths, duplicate paths, unsupported extensions, and protected documentation, test, or specification paths are refused before materialization.
- IA-004 -- Only listed executable implementation files route to Engineer; unlisted documentation remains Architect and test authority including the existing focused-regression rule is preserved.
- IA-005 -- Missing, stale, forged, or cross-repository source, constitution, package, compiled digest, or receipt provenance fails closed across all authority consumers.
- IA-006 -- A failed or interrupted bind cannot expose preliminary authorization; ordinary writes require complete registered materialization and coherent receipt provenance.
- IA-007 -- Broker, write scope, Doctor, release policy, frames, mutation validation, and verification effect inference agree on the same validated specialization or refuse missing context.
