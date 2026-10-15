import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMap, isScalar, isSeq, parseDocument } from 'yaml';
import type { RecipeHost } from '../recipes/adapters.js';

const DEFAULT_WORKFLOWS_ROOT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../resources/workflows',
);

/** Agent Skills core front-matter keys a shared SKILL.md may carry (resources/workflows/README.md). */
export const WORKFLOW_CORE_KEYS = [
  'name',
  'description',
  'license',
  'compatibility',
  'metadata',
] as const;

/** Claude-only keys the overlay may carry; any other key is refused (README contract). */
export const WORKFLOW_OVERLAY_KEYS = [
  'disable-model-invocation',
  'argument-hint',
  'when_to_use',
  'effort',
  'allowed-tools',
  'paths',
] as const;

/**
 * Workflow schema versions this package can install, each with the lowest pinned DEVAI
 * version whose CLI provides what a schema-version body may tell the agent to run.
 */
export const WORKFLOW_SCHEMA_SUPPORT: Readonly<Record<string, string>> = { '1': '2.7.0' };

/** Discovery locations a target repository may hold skills in; one name may appear once. */
export const SKILL_DISCOVERY_ROOTS = ['.claude/skills', '.agents/skills', '.codex/skills'] as const;

const HOST_ROOTS: Readonly<Record<RecipeHost, string>> = {
  claude: '.claude/skills',
  codex: '.agents/skills',
};

/** Host preprocessing syntax a shared body must not contain. */
const HOST_SYNTAX: readonly { readonly label: string; readonly pattern: RegExp }[] = [
  { label: '!`cmd`', pattern: /!`/u },
  { label: '$ARGUMENTS', pattern: /\$ARGUMENTS/u },
  { label: '${CLAUDE_*}', pattern: /\$\{CLAUDE_/u },
];

const OPENAI_SHAPE: Readonly<Record<string, readonly string[] | null>> = {
  interface: [
    'display_name',
    'short_description',
    'icon_small',
    'icon_large',
    'brand_color',
    'default_prompt',
  ],
  policy: ['allow_implicit_invocation'],
  dependencies: null,
};

export type WorkflowSkillErrorCode =
  | 'WORKFLOW_SKILL_SOURCE_INVALID'
  | 'WORKFLOW_SKILL_INVOCATION_MISMATCH'
  | 'WORKFLOW_SKILL_HOST_SYNTAX'
  | 'WORKFLOW_SKILL_OPENAI_YAML_INVALID'
  | 'WORKFLOW_SKILL_DUPLICATE'
  | 'WORKFLOW_SKILL_SCHEMA_UNSUPPORTED'
  | 'WORKFLOW_SKILL_DRIFT';

export interface WorkflowSkillError extends Error {
  readonly code: WorkflowSkillErrorCode;
}

export function workflowSkillError(code: WorkflowSkillErrorCode, detail: string): Error {
  return Object.assign(new Error(`${code}: ${detail}`), { code });
}

export interface LoadedWorkflowSkill {
  readonly name: string;
  readonly sourceDir: string;
  /** SKILL.md bytes as authored; the Codex output is these bytes verbatim. */
  readonly skillMarkdown: string;
  /** The raw core front matter between the delimiters, without a trailing newline. */
  readonly coreFrontMatter: string;
  readonly core: Readonly<Record<string, unknown>>;
  readonly body: string;
  /** The overlay mapping text with any leading document marker removed, newline-terminated. */
  readonly overlayText: string;
  readonly overlay: Readonly<Record<string, unknown>>;
  readonly openAiYaml: string;
  readonly openAi: Readonly<Record<string, unknown>>;
}

export interface WorkflowSkillFile {
  readonly host: RecipeHost;
  readonly path: string;
  readonly content: string;
}

function parseMapping(text: string, onError: (detail: string) => Error): Record<string, unknown> {
  const document = parseDocument(text, { uniqueKeys: true, prettyErrors: false });
  if (document.errors.length > 0) throw onError(document.errors[0]?.message ?? 'parse error');
  if (!isMap(document.contents)) throw onError('top level is not a mapping');
  return document.toJS() as Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readSource(path: string, name: string): string {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    throw workflowSkillError('WORKFLOW_SKILL_SOURCE_INVALID', `${name}: ${path} is unreadable`);
  }
}

/**
 * Validates the Codex sidecar before anything is copied: a malformed or misshapen
 * `agents/openai.yaml` makes Codex fall back to implicit invocation without a warning.
 */
export function validateOpenAiYaml(name: string, text: string): Record<string, unknown> {
  const invalid = (detail: string) =>
    workflowSkillError('WORKFLOW_SKILL_OPENAI_YAML_INVALID', `${name}: ${detail}`);
  const document = parseDocument(text, { uniqueKeys: true, prettyErrors: false });
  if (document.errors.length > 0) throw invalid(document.errors[0]?.message ?? 'parse error');
  if (!isMap(document.contents)) throw invalid('top level is not a mapping');
  for (const pair of document.contents.items) {
    const key = isScalar(pair.key) ? String(pair.key.value) : '';
    if (!(key in OPENAI_SHAPE)) throw invalid(`unexpected key '${key}'`);
    const allowed = OPENAI_SHAPE[key];
    if (key === 'dependencies') {
      if (!isMap(pair.value)) throw invalid('dependencies is not a mapping');
      continue;
    }
    if (!isMap(pair.value)) throw invalid(`${key} is not a mapping`);
    for (const child of pair.value.items) {
      const childKey = isScalar(child.key) ? String(child.key.value) : '';
      if (allowed !== null && allowed !== undefined && !allowed.includes(childKey)) {
        throw invalid(`unexpected key '${key}.${childKey}'`);
      }
      if (!isScalar(child.value) || isSeq(child.value)) {
        throw invalid(`${key}.${childKey} is not a scalar`);
      }
      const value: unknown = child.value.value;
      if (key === 'policy' && typeof value !== 'boolean') {
        throw invalid(`${key}.${childKey} is not a boolean`);
      }
      if (key === 'interface' && typeof value !== 'string') {
        throw invalid(`${key}.${childKey} is not a string`);
      }
    }
  }
  const parsed = document.toJS() as Record<string, unknown>;
  const policy = parsed['policy'];
  if (!isRecord(policy) || typeof policy['allow_implicit_invocation'] !== 'boolean') {
    throw invalid('policy.allow_implicit_invocation must be present and boolean');
  }
  return parsed;
}

function loadOne(sourceDir: string, name: string): LoadedWorkflowSkill {
  const invalid = (detail: string) =>
    workflowSkillError('WORKFLOW_SKILL_SOURCE_INVALID', `${name}: ${detail}`);
  const skillMarkdown = readSource(join(sourceDir, 'SKILL.md'), name);
  const match = /^---\n([\s\S]*?)\n---\n/u.exec(skillMarkdown);
  if (match === null) throw invalid('SKILL.md has no front matter');
  const coreFrontMatter = match[1] ?? '';
  const core = parseMapping(coreFrontMatter, (detail) =>
    invalid(`SKILL.md front matter: ${detail}`),
  );
  const extra = Object.keys(core).filter(
    (key) => !(WORKFLOW_CORE_KEYS as readonly string[]).includes(key),
  );
  if (extra.length > 0) throw invalid(`SKILL.md carries non-core keys ${extra.join(', ')}`);
  if (core['name'] !== name) throw invalid(`SKILL.md name '${String(core['name'])}' ≠ directory`);
  if (typeof core['description'] !== 'string' || core['description'].length === 0) {
    throw invalid('SKILL.md description is missing');
  }

  const overlaySource = readSource(join(sourceDir, 'claude.overlay.yaml'), name);
  const overlayText = `${overlaySource.replace(/^---[ \t]*\n/u, '').trimEnd()}\n`;
  const overlay = parseMapping(overlayText, (detail) => invalid(`claude.overlay.yaml: ${detail}`));
  for (const key of Object.keys(overlay)) {
    if (!(WORKFLOW_OVERLAY_KEYS as readonly string[]).includes(key)) {
      throw invalid(`claude.overlay.yaml carries '${key}', which is not a Claude-only key`);
    }
  }
  const disable = overlay['disable-model-invocation'];
  if (disable !== undefined && typeof disable !== 'boolean') {
    throw invalid('claude.overlay.yaml disable-model-invocation is not a boolean');
  }

  const openAiYaml = readSource(join(sourceDir, 'agents', 'openai.yaml'), name);
  const openAi = validateOpenAiYaml(name, openAiYaml);
  return {
    name,
    sourceDir,
    skillMarkdown,
    coreFrontMatter,
    core,
    body: skillMarkdown.slice(match[0].length),
    overlayText,
    overlay,
    openAiYaml,
    openAi,
  };
}

/** Loads every workflow bundle under the canonical source root, sorted by name. */
export function loadWorkflowSkills(
  resourcesRoot: string = DEFAULT_WORKFLOWS_ROOT,
): readonly LoadedWorkflowSkill[] {
  return readdirSync(resourcesRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .map((name) => loadOne(join(resourcesRoot, name), name));
}

/** True when `pinned` is at least `floor` (major.minor.patch; a pre-release suffix is ignored). */
function versionAtLeast(pinned: string, floor: string): boolean {
  const parts = (value: string) =>
    (value.split('-')[0] ?? '').split('.').map((part) => Number.parseInt(part, 10) || 0);
  const a = parts(pinned);
  const b = parts(floor);
  for (let index = 0; index < 3; index += 1) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference !== 0) return difference > 0;
  }
  return true;
}

/** The checks that need no target repository: invocation parity, host syntax and schema support. */
export function validateWorkflowSkill(skill: LoadedWorkflowSkill, pinnedVersion: string): void {
  const disabled = skill.overlay['disable-model-invocation'] === true;
  const policy = skill.openAi['policy'] as Record<string, unknown>;
  const implicit = policy['allow_implicit_invocation'] === true;
  if (disabled === implicit) {
    throw workflowSkillError(
      'WORKFLOW_SKILL_INVOCATION_MISMATCH',
      `${skill.name}: claude.overlay.yaml disable-model-invocation is ${String(disabled)} but agents/openai.yaml policy.allow_implicit_invocation is ${String(implicit)}`,
    );
  }
  for (const { label, pattern } of HOST_SYNTAX) {
    if (pattern.test(skill.skillMarkdown)) {
      throw workflowSkillError(
        'WORKFLOW_SKILL_HOST_SYNTAX',
        `${skill.name}: the shared SKILL.md contains host preprocessing syntax ${label}`,
      );
    }
  }
  const metadata = skill.core['metadata'];
  const schema = isRecord(metadata) ? metadata['devai-workflow-schema'] : undefined;
  const floor = typeof schema === 'string' ? WORKFLOW_SCHEMA_SUPPORT[schema] : undefined;
  if (floor === undefined) {
    throw workflowSkillError(
      'WORKFLOW_SKILL_SCHEMA_UNSUPPORTED',
      `${skill.name}: metadata.devai-workflow-schema ${JSON.stringify(schema ?? null)} is not a schema this package installs (${Object.keys(WORKFLOW_SCHEMA_SUPPORT).join(', ')})`,
    );
  }
  if (!versionAtLeast(pinnedVersion, floor)) {
    throw workflowSkillError(
      'WORKFLOW_SKILL_SCHEMA_UNSUPPORTED',
      `${skill.name}: workflow schema ${String(schema)} needs DEVAI ${floor} or newer; the target pins ${pinnedVersion}`,
    );
  }
}

/** The Claude Code SKILL.md: the authored core front matter, then the overlay keys, then the body. */
export function claudeSkillMarkdown(skill: LoadedWorkflowSkill): string {
  return `---\n${skill.coreFrontMatter}\n${skill.overlayText}---\n${skill.body}`;
}

function sha256Text(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function entryExists(path: string): boolean {
  return lstatSync(path, { throwIfNoEntry: false }) !== undefined;
}

/**
 * Refuses a skill name that already exists in a discovery location of the target, unless
 * it is the location this install writes and every planned file there is owned (recorded in
 * the prior binding receipt) or already holds the planned bytes.
 */
function assertNoDuplicate(
  targetRoot: string,
  name: string,
  planned: readonly WorkflowSkillFile[],
  owned: ReadonlyMap<string, string>,
  reserved: ReadonlySet<string>,
): void {
  if (reserved.has(name)) {
    throw workflowSkillError(
      'WORKFLOW_SKILL_DUPLICATE',
      `${name}: a recipe of the same name is installed by this package`,
    );
  }
  const written = new Set(Object.values(HOST_ROOTS));
  for (const root of SKILL_DISCOVERY_ROOTS) {
    const location = join(targetRoot, root, name);
    const stat = lstatSync(location, { throwIfNoEntry: false });
    if (stat === undefined) continue;
    const ours =
      written.has(root) &&
      stat.isDirectory() &&
      planned
        .filter((file) => file.path.startsWith(`${root}/${name}/`))
        .every((file) => {
          const absolute = join(targetRoot, file.path);
          if (!entryExists(absolute)) return true;
          const stat = lstatSync(absolute);
          if (!stat.isFile()) return false;
          const digest = sha256Text(readFileSync(absolute, 'utf8'));
          const recorded = owned.get(file.path);
          if (
            recorded !== undefined &&
            digest !== recorded &&
            digest !== sha256Text(file.content)
          ) {
            throw workflowSkillError(
              'WORKFLOW_SKILL_DRIFT',
              `${file.path} differs from what DEVAI last installed; restore or remove it, then re-run the bind`,
            );
          }
          return digest === sha256Text(file.content) || recorded === digest;
        }) &&
      readdirSync(location, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile() || entry.isSymbolicLink())
        .every((entry) => {
          const relative = `${root}/${name}/${join(entry.parentPath, entry.name)
            .slice(location.length + 1)
            .split('\\')
            .join('/')}`;
          return planned.some((file) => file.path === relative) || owned.has(relative);
        });
    if (!ours) {
      throw workflowSkillError(
        'WORKFLOW_SKILL_DUPLICATE',
        `${name}: ${root}/${name} already exists in the target and was not installed by DEVAI`,
      );
    }
  }
}

export interface WorkflowSkillPlanOptions {
  readonly targetRoot: string;
  /** The DEVAI version the target pins (project.json devai_version after the bind or upgrade). */
  readonly pinnedVersion: string;
  readonly resourcesRoot?: string;
  /** Paths and sha256 digests recorded by the prior workflow-skills binding receipt. */
  readonly owned?: ReadonlyMap<string, string>;
  /** Skill names another installer of this package owns (the recipes). */
  readonly reservedNames?: readonly string[];
}

export interface WorkflowSkillPlan {
  readonly skills: readonly string[];
  readonly files: readonly WorkflowSkillFile[];
}

/**
 * Builds the per-host workflow skill files for one target and fails closed on the first
 * violated rule of resources/workflows/README.md. Claude Code gets SKILL.md with the overlay
 * merged into its front matter; Codex gets SKILL.md verbatim and agents/openai.yaml copied.
 * The body after the front matter is byte-identical in both hosts.
 */
export function buildWorkflowSkillPlan(options: WorkflowSkillPlanOptions): WorkflowSkillPlan {
  const targetRoot = resolve(options.targetRoot);
  const owned = options.owned ?? new Map<string, string>();
  const reserved = new Set(options.reservedNames ?? []);
  const skills = loadWorkflowSkills(options.resourcesRoot);
  const files: WorkflowSkillFile[] = [];
  for (const skill of skills) {
    validateWorkflowSkill(skill, options.pinnedVersion);
    const planned: WorkflowSkillFile[] = [
      {
        host: 'claude',
        path: `${HOST_ROOTS.claude}/${skill.name}/SKILL.md`,
        content: claudeSkillMarkdown(skill),
      },
      {
        host: 'codex',
        path: `${HOST_ROOTS.codex}/${skill.name}/SKILL.md`,
        content: skill.skillMarkdown,
      },
      {
        host: 'codex',
        path: `${HOST_ROOTS.codex}/${skill.name}/agents/openai.yaml`,
        content: skill.openAiYaml,
      },
    ];
    assertNoDuplicate(targetRoot, skill.name, planned, owned, reserved);
    files.push(...planned);
  }
  return { skills: skills.map((skill) => skill.name), files };
}
