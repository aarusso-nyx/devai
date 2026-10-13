---
id: ADR-CHK-0009
title: Align generated artifact uploads with the reviewed action pin
type: adr
status: accepted
date: 2026-10-13
authority: Architect
supersedes: []
provenance:
  - law/adr/ADR-CHK-0002-toolchain-manifest.md
  - law/policy/adopter-defaults/toolchain.json
affected_rules:
  - law/policy/adopter-defaults/toolchain.json
  - packages/cli/src/services/ci-scaffold/workflows.ts
  - packages/cli/src/services/github-actions-adapter/index.ts
inspector_acceptance:
  - IA-001 -- Installed-package generation of every workflow that uploads artifacts uses actions/upload-artifact@043fb46d1a93c77aae656e7c1c64a875d1fc6a0a, with v7.0.1 as its reviewed source ref; no generated workflow retains the v4.6.2 pin.
  - IA-002 -- Generated upload steps retain their required names, paths, missing-file treatment, permissions, and artifact custody checks; action-pin mismatch or malformed defaults still refuse.
  - IA-003 -- A generated workflow and its adopter toolchain manifest agree on the full immutable digest; previously generated adopter workflows are not silently rewritten.
---

# Align generated artifact uploads with the reviewed action pin

## Decision

The packaged adopter toolchain default pins `actions/upload-artifact` to the
official `v7.0.1` commit
`043fb46d1a93c77aae656e7c1c64a875d1fc6a0a`. The tag-to-commit mapping
was checked against the action's upstream Git refs. The action metadata declares
the Node 24 runtime and retains the `name`, `path`, `if-no-files-found`,
`retention-days`, `compression-level`, `overwrite`, and `include-hidden-files`
inputs used by DEVAI-generated workflows. Generated workflow producers already
read the packaged default; no alternate literal pin is authorized.

ADR-CHK-0002 continues to govern manifest identity and mismatch refusal. This
change does not authorize an implicit rewrite of an adopter's toolchain manifest
or existing workflow. An adopter explicitly aligns its owned manifest and
regenerates its workflows with the supported CLI, then verifies both against
the same full digest before using the workflow.

## Verification boundary

Inspector acceptance covers the installed package, including every generated
upload step and refusal on mismatched or malformed pins. It also checks that
the upload action's version change does not remove required artifact custody,
failure, or retention behavior. A passing pin comparison alone is not a claim
that an upload ran successfully on GitHub Actions.
