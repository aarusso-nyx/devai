# Proposed ADR: common Git for Linux partition checks

Status: proposed for review, not accepted. Base: DEVAI `67dcf93804ab07621497936bb1669f0908b8f3ff`. This is a local review packet, not an authorization, a workflow edit, or release evidence. PR #438's candidate remains `e1cd4dd4342a16196f8b9ee060aa27b3e196915d`.

## Decision proposed

For the two Linux partition jobs, provision the same Git 2.47.3, matching the existing adopter-default and materialized toolchain manifest version, before the check runner resolves its task inputs. Preserve the complete actually observed `git --version` in task keys and the aggregator's existing equality and ownership checks. This is a CI-specific exact pin: ADR-CHK-0002's existing general preflight currently compares Git major, so this proposal does not claim it already enforces exact 2.47.3. The build's source is `https://www.kernel.org/pub/software/scm/git/git-2.47.3.tar.xz`, expected SHA-256 `9c2eb1250781b3e5bfef098572d07fdf132d67e6c065e4307332ade9819a1501`. On 2026-10-27 the downloaded bytes matched the corresponding entry in kernel.org's `sha256sums.asc`; the checksum signature was not verified, and this observation does not attest a binary or prove hosted-runner compatibility.

The initial bootstrap must read the desired version from `.devai/config/toolchain.json` and refuse unless it equals the pinned source version. Place version, URL and digest together in one reviewed repository script and make the workflow invoke that script in both partitions. The workflow checker must enforce invocation in each job before any runner preflight and affected run. Future manifest changes must update this source binding or fail closed. This avoids hand-editing generated `.devai/config` or changing the existing manifest but requires review against ADR-CHK-0002's single-manifest rule. The native APFS job is outside this Linux partition decision.

## Proposed script contract and workflow patch

Add `scripts/process/install-pr-git.sh`, executable, with `set -euo pipefail`, and implement this sequence (shell commands are a precise implementation sketch; paths remain fixed literals, no untrusted interpolation):

```bash
version=$(node -p 'JSON.parse(require("fs").readFileSync(".devai/config/toolchain.json", "utf8")).runtimes.git')
[ "$version" = '2.47.3' ] || { printf '%s\n' 'Git manifest/source pin mismatch' >&2; exit 1; }
work="$RUNNER_TEMP/devai-pr-git"
prefix="$work/install"
mkdir "$work"
curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' --retry 2 \
  'https://www.kernel.org/pub/software/scm/git/git-2.47.3.tar.xz' -o "$work/source.tar.xz"
printf '%s  %s\n' '9c2eb1250781b3e5bfef098572d07fdf132d67e6c065e4307332ade9819a1501' "$work/source.tar.xz" | sha256sum --check --status
mkdir "$work/source"
tar -xJf "$work/source.tar.xz" --strip-components=1 -C "$work/source"
cd "$work/source"
make configure
./configure --prefix="$prefix" --without-tcltk
make -j2 NO_GETTEXT=YesPlease
make install NO_GETTEXT=YesPlease
[ "$("$prefix/bin/git" --version)" = 'git version 2.47.3' ]
printf '%s\n' "$prefix/bin" >> "$GITHUB_PATH"
```

Prerequisites and supported configure flags must be verified on the actual hosted runner before adoption; command failures refuse the job and there is no system-Git fallback. The checkout uses the runner Git before this step; verify exact checkout commit and tree after installation, and use the installed Git for all subsequent steps. Add a subsequent step which asserts `command -v git` equals the expected prefix path, asserts the version string, checks commit/tree and performs the read-only Git operations used by preflight. Both jobs use the same `ubuntu-latest` image label but may have different images; image identity and available dependencies must be recorded. Check HTTPS transport with the provisioned Git against an appropriate controlled local HTTPS fixture, without passing credentials. This sketch deliberately makes no claim that the independently compiled binaries are byte-identical; the existing runner binds reported version, not executable hash. Consider this limitation in independent review.

Workflow patch in both `gate-cli` and `gate-rest`: insert a `Provision partition Git` step after checkout and after `Set up pnpm and Node` (the script needs Node to read the manifest), before bootstrap and preflight; a following verification step verifies PATH and version. Maintain exact checkout, `contents: read`, existing partition commands, job results and aggregation. No new action is required. Don't invoke build on the native APFS or aggregation job. No cache until a separately reviewed, content-bound design exists. On existing job timeout of 20 minutes, cold builds may cause a timeout; measure representative clean runs and adjust only on evidence without changing gate conditions.

## Diagnostics companion patch

Apply the exact safety design and test cases in `CI-PARTITION-CORRECTION-PROPOSAL.md`, substituting Git 2.47.3 and its digest for the superseded Git 2.55 source example. Redirect both stdout and stderr into private runner files, preserving exit status; never upload raw files. A collector produces a bounded validated diagnostic record with failure counts and hashed repository-relative test-file identities plus stable ordinals, not untrusted names, paths, stack traces, assertion values or arbitrary output. A Vitest reporter or other specifically tested machine-readable source must actually provide those identities; if it cannot be bound to the run, output `diagnostic-unavailable` and fail closed. This record alone cannot explain assertion content. Project only validated fields needed for the aggregator, retain plan order, exact equality and all ownership/verdict checks, and prevent aggregate findings from echoing raw untrusted values. Preserve existing tests; introduce new tests for the safe collector and projection.

## Required verification and review

1. Unit tests prove manifest mismatch, wrong checksum, truncated download, unsupported redirect, missing dependency, failed build, wrong version, and PATH shadowing refuse before affected checks, with no fallback. Confirm the publisher checksum and source digest again at review. Pinning a downloaded digest is not a verification of publisher signature.
2. On a representative GitHub Linux runner, measure cold provision and complete job time; record compiler, build dependencies, image identity, exact resulting Git version and functional operations needed by DEVAI. Verify both jobs see the same full version and task-policy digest. Investigate incompatibility rather than assuming 2.47.3 is usable. Under deliberately different Git versions, aggregation must still reject unequal task-policy digests.
3. Test passing and failing Vitest runs, absent/partial output, timeout, multiple failures, duplicate test names, wrong task key, mismatched candidate, path traversal, symlinks, malformed/oversize files and terminal control sequences. Inject sentinel secrets into all untrusted fields; assert none appear in emitted logs or uploaded files and failure remains failure. Validate the hash/ordinal mapping locally against the exact candidate.
4. Run focused tests, workflow checker, affected and ADR/trace checks required by repository rules; independently review policy fit, source provenance, dependency acquisition, reporting confidentiality and unchanged gate semantics. Observe an actual hosted run after the correction is separately authorized; do not represent local tests as CI success or infer the original failure's cause.

## Authority

No Owner receipt exists for a future workflow commit. Once the exact implementation is committed locally and independently reviewed, request the Owner authorization for the exact workflow SHA and any applicable policy changes, then separately obtain the requested external effects. Do not modify PR #438 or push, create a PR, merge, publish, or claim a receipt from this packet.
