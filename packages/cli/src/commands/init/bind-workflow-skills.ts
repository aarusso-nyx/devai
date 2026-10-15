import {
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  runAuthorityHostEffectsWithRollback,
  writeFileSync,
} from '@devai-nyx/authority';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import {
  buildHookFiles,
  buildWorkflowSkillPlan,
  CLAUDE_SETTINGS_PATH,
  CODEX_HOOKS_PATH,
  HOOK_SCRIPT_PATH,
  loadRecipes,
  resolveCanonicalPolicyContent,
} from '@devai-nyx/skills';
import { EXIT_FAIL, EXIT_PASS } from '@devai-nyx/utils';
import { resolveCliVersion } from '../../version.js';
import { isJsonObject, jsonBytes } from '../../services/adopter-policy.js';
import { DEFAULT_REPO_ROOT, emit, type InitBindOptions } from './shared.js';

/** The binding receipt of the workflow-skills segment (ADR-GOV-0027). */
export const WORKFLOW_SKILLS_RECEIPT = '.devai/config/workflow-skills-binding.json';
const PROJECT = '.devai/config/project.json';
const AUTHORITY_POLICY = '.devai/config/authority-policy.json';
/** Host settings the bind merges into rather than owns. */
const MERGED = new Set([CLAUDE_SETTINGS_PATH, CODEX_HOOKS_PATH]);

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function readTextIfPresent(path: string): string | null {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat === undefined) return null;
  if (!stat.isFile()) throw new Error(`WORKFLOW_SKILL_DRIFT: ${path} is not a regular file`);
  return readFileSync(path, 'utf8');
}

function readJson(path: string): unknown {
  const text = readTextIfPresent(path);
  if (text === null) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** The owned paths and digests the prior binding receipt recorded, if any. */
export function readWorkflowSkillsReceipt(
  targetRoot: string,
): ReadonlyMap<string, string> | undefined {
  const receipt = readJson(join(targetRoot, WORKFLOW_SKILLS_RECEIPT));
  if (receipt === undefined) return undefined;
  const files = isJsonObject(receipt) ? receipt['files'] : undefined;
  if (!isJsonObject(files)) {
    throw new Error(`WORKFLOW_SKILL_DRIFT: ${WORKFLOW_SKILLS_RECEIPT} is unreadable`);
  }
  return new Map(
    Object.entries(files).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}

export interface WorkflowSkillsBindPlan {
  readonly pinnedVersion: string;
  readonly skills: readonly string[];
  /** Final bytes per repository-relative path, the receipt last. */
  readonly files: ReadonlyMap<string, string>;
  /** The subset whose bytes differ from the target today. */
  readonly changed: readonly { readonly path: string; readonly operation: 'create' | 'update' }[];
}

/**
 * Plans the workflow-skills segment for one target at one pinned version: the per-host skill
 * files, the generated hook script, the merged Claude and Codex hook settings, and the binding
 * receipt. An owned file edited since the last bind, or a hook script DEVAI did not write, is
 * refused rather than overwritten.
 */
export function planWorkflowSkillsBind(
  targetRoot: string,
  pinnedVersion: string,
): WorkflowSkillsBindPlan {
  const owned = readWorkflowSkillsReceipt(targetRoot) ?? new Map<string, string>();
  const skillPlan = buildWorkflowSkillPlan({
    targetRoot,
    pinnedVersion,
    owned,
    reservedNames: loadRecipes().map((recipe) => recipe.manifest.name),
  });
  const hookFiles = buildHookFiles({
    forbiddenActions: JSON.parse(resolveCanonicalPolicyContent('forbidden-actions.json')),
    authorityPolicy: readJson(join(targetRoot, AUTHORITY_POLICY)),
    claudeSettings: readTextIfPresent(join(targetRoot, CLAUDE_SETTINGS_PATH)),
    codexHooks: readTextIfPresent(join(targetRoot, CODEX_HOOKS_PATH)),
  });
  const files = new Map<string, string>();
  for (const file of [...skillPlan.files, ...hookFiles]) files.set(file.path, file.content);
  const ownedDigests: Record<string, string> = {};
  for (const [path, bytes] of files) {
    if (MERGED.has(path)) continue;
    const current = readTextIfPresent(join(targetRoot, path));
    if (current !== null && current !== bytes && owned.get(path) !== sha256(current)) {
      throw new Error(
        `WORKFLOW_SKILL_DRIFT: ${path} differs from what DEVAI last installed; restore or remove it, then re-run the bind`,
      );
    }
    ownedDigests[path] = sha256(bytes);
  }
  const receipt = {
    schemaVersion: '1.0.0',
    id: 'workflow-skills-binding',
    package_version: resolveCliVersion(),
    pinned_version: pinnedVersion,
    skills: skillPlan.skills,
    hosts: { claude: '.claude/skills', codex: '.agents/skills' },
    hooks: { script: HOOK_SCRIPT_PATH, claude: CLAUDE_SETTINGS_PATH, codex: CODEX_HOOKS_PATH },
    files: Object.fromEntries(Object.entries(ownedDigests).sort(([a], [b]) => (a < b ? -1 : 1))),
  };
  const priorReceipt = readJson(join(targetRoot, WORKFLOW_SKILLS_RECEIPT));
  // The receipt is rewritten only when what it records moved, so a re-run is a no-op.
  const standing =
    isJsonObject(priorReceipt) &&
    JSON.stringify({ ...priorReceipt, package_version: receipt.package_version }) ===
      JSON.stringify(receipt);
  if (!standing) files.set(WORKFLOW_SKILLS_RECEIPT, jsonBytes(receipt));
  const changed = [...files].flatMap(([path, bytes]) => {
    const current = readTextIfPresent(join(targetRoot, path));
    if (current === bytes) return [];
    return [{ path, operation: current === null ? ('create' as const) : ('update' as const) }];
  });
  return { pinnedVersion, skills: skillPlan.skills, files, changed };
}

/** Writes the changed files of a plan; the caller owns the rollback scope. */
export function writeWorkflowSkillsPlan(targetRoot: string, plan: WorkflowSkillsBindPlan): void {
  const changed = new Set(plan.changed.map((entry) => entry.path));
  for (const [path, bytes] of plan.files) {
    if (!changed.has(path)) continue;
    const absolute = join(targetRoot, path);
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, bytes);
  }
}

function pinnedVersionOf(targetRoot: string): string {
  const project = readJson(join(targetRoot, PROJECT));
  const version = isJsonObject(project) ? project['devai_version'] : undefined;
  if (typeof version !== 'string') {
    throw Object.assign(
      new Error(
        `WORKFLOW_SKILL_SCHEMA_UNSUPPORTED: ${PROJECT} pins no devai_version; bind the repository first`,
      ),
      { code: 'WORKFLOW_SKILL_SCHEMA_UNSUPPORTED' },
    );
  }
  return version;
}

/** devai init bind --workflow-skills: install the workflow skills and the diagnostic hooks. */
export function bindWorkflowSkills(options: InitBindOptions): void {
  try {
    const targetRoot = realpathSync(resolve(options.target ?? DEFAULT_REPO_ROOT));
    const plan = planWorkflowSkillsBind(targetRoot, pinnedVersionOf(targetRoot));
    const summary = {
      pinned_version: plan.pinnedVersion,
      skills: plan.skills,
      changed_files: plan.changed,
    };
    if (options.write !== true) {
      emit(
        { plan: summary },
        options.human === true,
        `init bind --workflow-skills (plan only): ${String(plan.skills.length)} skills, ${String(plan.changed.length)} file(s) to write; re-run with --write`,
      );
      process.exitCode = EXIT_PASS;
      return;
    }
    runAuthorityHostEffectsWithRollback(
      plan.changed.map((entry) => join(targetRoot, entry.path)),
      () => writeWorkflowSkillsPlan(targetRoot, plan),
    );
    emit(
      { plan: summary, written: plan.changed.map((entry) => entry.path) },
      options.human === true,
      `init bind --workflow-skills: ${String(plan.skills.length)} skills, ${String(plan.changed.length)} file(s) written`,
    );
    process.exitCode = EXIT_PASS;
  } catch (error) {
    process.stderr.write(
      `devai init bind --workflow-skills: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = EXIT_FAIL;
  }
}
