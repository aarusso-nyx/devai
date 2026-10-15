import {
  accessSync,
  constants as fsConstants,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, isAbsolute, join, resolve } from 'node:path';
import { spawnSync } from '@devai-nyx/authority';
import { providerReplySchema, replyProjectionIdentity } from '@devai-nyx/schemas';
import { agentCliEnvironment } from '../agent-cli/index.js';
import type { ReplySchemaName, StructuredReply } from './extract.js';
import { startHistory } from './history.js';
import { THINKING_DISPLAY_UPDATES_BETA, refusalRoute } from './worker-harness.js';

export * from './extract.js';
export * from './history.js';
export * from './worker-harness.js';

async function optionalModule<T>(name: string, load: () => Promise<T>): Promise<T> {
  try {
    return await load();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ERR_MODULE_NOT_FOUND') {
      throw new Error(`OPTIONAL_DEPENDENCY_MISSING:${name}`);
    }
    throw error;
  }
}

export type ModelProvider = 'claude' | 'codex' | 'claude-cli' | 'codex-cli';

export interface ModelBridgeOptions {
  readonly provider: ModelProvider;
  readonly model: string;
  readonly timeout_ms?: number;
  /**
   * Claude API only (ADR-MDL-0010 decision 6): the model a refusal is rerouted to once,
   * from `model-runtime-registry.json` `model_features` (`modelFeatures`).
   */
  readonly refusal_fallback_model?: string;
  /**
   * Claude API only (ADR-MDL-0010 decision 2): the display every call of this bridge asks
   * for, as a call's own `thinking_display` does; set from `claudeApiHarnessOptions`.
   */
  readonly thinking_display?: 'updates';
}

/** Per-call request options. `response_schema` names the consumer's reply contract. */
export interface ModelBridgeCallOptions {
  /** Internal custodian bounds for this invocation. */
  readonly timeout_ms?: number;
  readonly max_output_bytes?: number;
  readonly max_output_tokens?: number;
  readonly temperature?: number;
  readonly response_format_json?: boolean;
  readonly response_schema?: ReplySchemaName;
  /**
   * Claude API only (ADR-MDL-0010 decision 2): ask for progress-update thinking blocks with
   * the display-updates beta. Set it from `wantsThinkingUpdates`; sampling is then left at
   * the model default, which thinking requires.
   */
  readonly thinking_display?: 'updates';
}

type FinishReason = 'stop' | 'length' | 'tool_use' | 'error';

/** The consumer schema as a provider receives it; strict for the OpenAI-backed hosts. */
function providerSchema(name: ReplySchemaName, strict: boolean): Record<string, unknown> {
  return providerReplySchema(name, strict);
}

function projectionIdentity(
  name: ReplySchemaName | undefined,
  schema: Record<string, unknown> | undefined,
): StructuredReply['projection'] {
  return name === undefined || schema === undefined ? undefined : replyProjectionIdentity(name);
}

function providerSchemaName(name: ReplySchemaName): string {
  return name.replace(/\.schema\.json$/u, '').replace(/-/gu, '_');
}

interface BridgeResponse extends StructuredReply {
  readonly host_observation?: {
    readonly argv: readonly string[];
    readonly status: number;
    readonly stdout: Uint8Array;
    readonly stderr: Uint8Array;
  };
  readonly text: string;
  readonly family: string;
  readonly model: string;
  readonly usage: {
    readonly input_tokens: number;
    readonly output_tokens: number;
    readonly cost_usd: number;
  };
  readonly finish_reason: FinishReason;
  /**
   * A refused call: its category, and the fallback it was routed to, if any. A fallback
   * that refused too is the terminal refusal, kept apart from the routing event.
   */
  readonly refusal?: {
    readonly category: string | null;
    readonly refused_model: string;
    readonly routed_to: string | null;
    readonly terminal?: { readonly category: string | null; readonly model: string };
  };
  /** Non-empty progress-update thinking blocks, when `thinking_display` asked for them. */
  readonly progress_updates?: readonly string[];
  readonly latency_ms: number;
  readonly json?: unknown;
  /** Only inventories actually present in the host transcript are reported. */
  readonly isolation?: {
    readonly tools: readonly unknown[];
    readonly mcp_servers: readonly unknown[];
  };
}

function parsedJson(text: string, requested: boolean): unknown | undefined {
  if (!requested) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** Actual requests/refusals anywhere in a transcript remain failures. A formatter name is no exception. */
function unsafeEvent(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(unsafeEvent);
  const node = record(value);
  if (node === undefined) return false;
  if (
    typeof node['type'] === 'string' &&
    /tool|mcp|command_execution|refusal|error|failed/iu.test(node['type'])
  )
    return true;
  if (
    node['is_error'] === true ||
    (node['status'] !== undefined &&
      !['in_progress', 'completed', 'success'].includes(String(node['status']))) ||
    (node['stop_reason'] !== undefined &&
      !['end_turn', 'stop_sequence'].includes(String(node['stop_reason']))) ||
    (node['finish_reason'] !== undefined && node['finish_reason'] !== 'stop') ||
    node['error'] != null ||
    node['function_call'] != null ||
    (node['refusal'] != null && node['refusal'] !== '') ||
    (node['tool_calls'] != null &&
      (!Array.isArray(node['tool_calls']) || node['tool_calls'].length > 0))
  )
    return true;
  if (serverToolUse(node)) return true;
  for (const key of ['tools', 'mcp_servers']) {
    if (node[key] !== undefined && (!Array.isArray(node[key]) || node[key].length > 0)) return true;
  }
  return Object.values(node).some(unsafeEvent);
}

/**
 * Server-side tool use the provider reports only as usage counters (web search or fetch
 * run by the API itself, never as a transcript event): any `server_tool_use` counter or
 * per-model `webSearchRequests`/`webFetchRequests` that is not exactly zero.
 */
function serverToolUse(node: Record<string, unknown>): boolean {
  const counters = node['server_tool_use'];
  if (
    counters !== undefined &&
    (record(counters) === undefined ||
      Object.values(counters as Record<string, unknown>).some((count) => count !== 0))
  )
    return true;
  return ['webSearchRequests', 'webFetchRequests'].some(
    (key) => node[key] !== undefined && node[key] !== 0,
  );
}

function statusMatches(values: readonly unknown[], allowed: readonly string[]): boolean {
  return values.every((value) => {
    const status = record(value)?.['status'];
    return status === undefined || (typeof status === 'string' && allowed.includes(status));
  });
}

/** Reconcile metadata that the host actually observed; absent optional fields stay absent. */
function transcriptState() {
  let failed = false;
  const identities = new Map<string, string>();
  const items = new Map<string, { type: string; open: boolean }>();
  const anonymous = new Set<string>();
  const identity = (kind: string, values: unknown[]) => {
    for (const value of values) {
      if (value === undefined) continue;
      if (typeof value !== 'string' || value.length === 0) {
        failed = true;
        continue;
      }
      const prior = identities.get(kind);
      if (prior !== undefined && prior !== value) failed = true;
      identities.set(kind, value);
    }
  };
  return {
    identity,
    item(
      node: Record<string, unknown>,
      type: string,
      phase: 'started' | 'updated' | 'completed',
      eventId?: unknown,
    ) {
      const allowed = phase === 'completed' ? 'completed' : 'in_progress';
      if (node['status'] !== undefined && node['status'] !== allowed) failed = true;
      const ids = [node['id'], eventId].filter((id) => id !== undefined);
      if (ids.some((id) => typeof id !== 'string' || id.length === 0) || new Set(ids).size > 1) {
        failed = true;
        return;
      }
      const id = ids[0] as string | undefined;
      if (id === undefined) {
        if (phase === 'started' && anonymous.has(type)) failed = true;
        if (phase === 'completed') anonymous.delete(type);
        else anonymous.add(type);
        return;
      }
      const prior = items.get(id);
      if (prior !== undefined && (prior.type !== type || !prior.open || phase === 'started'))
        failed = true;
      items.set(id, { type, open: phase !== 'completed' });
    },
    complete() {
      return !failed && anonymous.size === 0 && ![...items.values()].some((item) => item.open);
    },
  };
}

function claudeContent(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.every((part) => {
      const item = record(part);
      return (
        item !== undefined &&
        ['text', 'thinking', 'redacted_thinking'].includes(String(item['type']))
      );
    })
  );
}

/** Only recognized SDK control containers are inspected; selected JSON/text remains data. */
function apiFinish(provider: ModelProvider, value: unknown): FinishReason {
  const response = record(value);
  if (response === undefined) return 'error';
  const containers: Record<string, unknown>[] = [response];
  let reason: unknown;
  if (provider === 'claude') {
    if (
      (response['type'] !== undefined && response['type'] !== 'message') ||
      (response['role'] !== undefined && response['role'] !== 'assistant') ||
      !claudeContent(response['content'])
    )
      return 'error';
    reason = response['stop_reason'];
    containers.push(...(response['content'] as Record<string, unknown>[]));
  } else {
    const choices = response['choices'];
    if (
      (response['object'] !== undefined && response['object'] !== 'chat.completion') ||
      !Array.isArray(choices) ||
      choices.length !== 1
    )
      return 'error';
    for (const choice of choices) {
      const selected = record(choice);
      const message = record(selected?.['message']);
      if (
        selected === undefined ||
        message === undefined ||
        (message['role'] !== undefined && message['role'] !== 'assistant')
      )
        return 'error';
      reason = selected['finish_reason'];
      containers.push(selected, message);
    }
  }
  // A supplied SDK container is metadata, unlike parsed verdicts or content text.
  for (const node of containers) {
    if (node['container'] !== undefined && node['container'] !== null) {
      const container = record(node['container']);
      if (container === undefined) return 'error';
      if (!containers.includes(container)) containers.push(container);
    }
  }
  const completion = (marker: unknown): 'stop' | 'length' | undefined => {
    if (['stop', 'end_turn', 'stop_sequence', 'completed'].includes(String(marker))) return 'stop';
    if (['length', 'max_tokens'].includes(String(marker))) return 'length';
    return undefined;
  };
  const finish =
    provider === 'claude'
      ? reason === 'end_turn' || reason === 'stop_sequence'
        ? 'stop'
        : reason === 'max_tokens'
          ? 'length'
          : undefined
      : reason === 'stop'
        ? 'stop'
        : reason === 'length'
          ? 'length'
          : undefined;
  if (finish === undefined || !statusMatches(containers, ['completed'])) return 'error';
  const usage = record(response['usage']);
  if (usage !== undefined && serverToolUse(usage)) return 'error';
  for (const node of containers) {
    if (
      node['is_error'] === true ||
      node['error'] != null ||
      (node['refusal'] != null && node['refusal'] !== '') ||
      node['function_call'] != null ||
      (node['tool_calls'] != null &&
        (!Array.isArray(node['tool_calls']) || node['tool_calls'].length > 0)) ||
      (typeof node['type'] === 'string' &&
        /tool|mcp|command_execution|refusal|error|failed/iu.test(node['type']))
    )
      return 'error';
    for (const key of ['tools', 'mcp_servers']) {
      if (node[key] !== undefined && (!Array.isArray(node[key]) || node[key].length > 0))
        return 'error';
    }
    for (const key of ['stop_reason', 'finish_reason', 'terminal_reason']) {
      if (node[key] !== undefined && completion(node[key]) !== finish) return 'error';
    }
  }
  return finish;
}

function inventories(events: readonly Record<string, unknown>[]): BridgeResponse['isolation'] {
  const event = events.find(
    (entry) => Array.isArray(entry['tools']) && Array.isArray(entry['mcp_servers']),
  );
  return event === undefined
    ? undefined
    : {
        tools: event['tools'] as unknown[],
        mcp_servers: event['mcp_servers'] as unknown[],
      };
}

function hostEvents(stdout: string): Record<string, unknown>[] {
  let values: unknown[];
  try {
    values = [JSON.parse(stdout) as unknown];
  } catch {
    values = stdout
      .split('\n')
      .filter((line) => line.trim().length > 0)
      .map((line) => JSON.parse(line) as unknown);
  }
  return values.map((value) => {
    const event = record(value);
    if (event === undefined) throw new Error('MODEL_BRIDGE_HOST_EVENT_INVALID');
    return event;
  });
}

/**
 * The Claude terminal envelope's finish (ADR-MDL-0003). `claude -p --json-schema` delivers
 * the verdict through its structured-output formatter, so a completed structured reply
 * ends `stop_reason: tool_use` with `terminal_reason: completed` and `structured_output`
 * present: that conjunction is `stop`. The marker alone, a denied tool request, an error,
 * a non-completed terminal reason or a truncation is never a completed review.
 */
function claudeCliFinish(envelope: Record<string, unknown>): FinishReason {
  const denials = envelope['permission_denials'];
  if (denials !== undefined && (!Array.isArray(denials) || denials.length > 0)) return 'error';
  if (
    envelope['type'] !== 'result' ||
    envelope['subtype'] !== 'success' ||
    envelope['is_error'] !== false ||
    !statusMatches([envelope, record(envelope['turn'])], ['completed', 'success']) ||
    unsafeEvent({ ...envelope, stop_reason: undefined })
  )
    return 'error';
  if (envelope['stop_reason'] === 'max_tokens') return 'length';
  if (envelope['terminal_reason'] !== undefined && envelope['terminal_reason'] !== 'completed')
    return 'error';
  if (envelope['stop_reason'] === 'tool_use') {
    return envelope['terminal_reason'] === 'completed' &&
      record(envelope['structured_output']) !== undefined
      ? 'stop'
      : 'tool_use';
  }
  return envelope['stop_reason'] === 'end_turn' || envelope['stop_reason'] === 'stop_sequence'
    ? 'stop'
    : 'error';
}

/**
 * Claude review argv (ADR-MDL-0003): no built-in tools (`--tools ""`), no MCP server but
 * the explicitly empty set (`--strict-mcp-config` with an empty `--mcp-config`), no user,
 * project or local settings, no customizations (hooks, skills, plugins, CLAUDE.md:
 * `--safe-mode`), no slash commands or skills, and no persisted session. Every flag is
 * advertised by `claude --help` (Claude Code 2.1.277).
 */
export function claudeReviewArgv(
  model: string,
  schema: Record<string, unknown> | undefined,
  prompt: string,
): string[] {
  return [
    '--print',
    '--no-session-persistence',
    '--safe-mode',
    '--disable-slash-commands',
    '--setting-sources',
    '',
    '--strict-mcp-config',
    '--mcp-config',
    '{"mcpServers":{}}',
    '--tools',
    '',
    '--model',
    model,
    '--output-format',
    'json',
    ...(schema === undefined ? [] : ['--json-schema', JSON.stringify(schema)]),
    prompt,
  ];
}

/**
 * Codex features that expose a tool to the model and that `codex features list --disable
 * <feature>` (codex-cli 0.157.1, 2026-10-06) reports as effectively off. `unified_exec`
 * is not here: the same listing still reports it enabled after `--disable unified_exec`,
 * which does not matter (see codexReviewArgv). assertCodexReviewCompatibility checks this
 * list against the installed binary before every review.
 */
export const CODEX_REVIEW_DISABLED_FEATURES: readonly string[] = [
  'shell_tool',
  'apps',
  'browser_use',
  'computer_use',
  'in_app_browser',
  'multi_agent',
  'plugins',
  'image_generation',
  'view_image',
  'sleep_tool',
  'tool_suggest',
  'skill_search',
];

/**
 * Codex review argv (ADR-MDL-0003): an ephemeral read-only run in the empty review
 * workspace, without the user's `config.toml` (its MCP servers, hooks and profiles) or
 * execpolicy rules, with the MCP server table and the tools table overridden empty for any
 * other configuration layer, cached web search, the skills instruction block and sub-agents
 * off, and with every tool-bearing feature that can be switched off disabled before launch
 * (`--disable`, advertised by `codex exec --help`).
 *
 * What the model is offered (#321), observed on codex-cli 0.157.1 with gpt-6-sol and the live
 * server catalog by capturing the outgoing request at a local endpoint, no provider reached
 * (scripts/codex-review-probe): no command, file-read or web tool. The direct tools are
 * `exec` (code mode: a V8 isolate with no Node, filesystem or network), `wait` and
 * `request_user_input`/`request_user_input_async`; `exec` can call only `apply_patch`
 * (writes refused by the read-only sandbox), the goal tools and the clock. Without
 * `agents.enabled=false` the `collaboration` sub-agent tools (`spawn_agent` and others) are
 * offered too; `--disable multi_agent` does not remove them. The source agrees: at tag
 * rust-v0.157.1, `add_shell_tools` (codex-rs/core/src/tools/spec_plan.rs) registers no
 * command tool when `shell_tool` is disabled, whatever `unified_exec` reports. Any tool used
 * anyway is an item other than `agent_message`/`reasoning` and refuses the reply. Rerun the
 * probe's capture mode after a codex upgrade.
 */
export function codexReviewArgv(
  model: string,
  workspace: string,
  schemaPath: string | undefined,
  prompt: string,
): string[] {
  return [
    'exec',
    '--model',
    model,
    '--json',
    '--ephemeral',
    '--ignore-user-config',
    '--ignore-rules',
    '--skip-git-repo-check',
    '--cd',
    workspace,
    '--sandbox',
    'read-only',
    '--config',
    'mcp_servers={}',
    '--config',
    'tools={}',
    '--config',
    'web_search="disabled"',
    '--config',
    'skills.include_instructions=false',
    '--config',
    'agents.enabled=false',
    ...CODEX_REVIEW_DISABLED_FEATURES.flatMap((feature) => ['--disable', feature]),
    ...(schemaPath === undefined ? [] : ['--output-schema', schemaPath]),
    prompt,
  ];
}

/** Binaries (realpath and `--version` output) already checked by this process. */
const codexCompatible = new Set<string>();

/**
 * The `codex` a child process started with this PATH in `cwd` would run: the first PATH
 * entry holding an executable regular file named `codex`, as execvp chooses it, with a
 * relative or empty entry resolved against the child's working directory. The path is
 * returned unresolved, so its basename stays `codex` for the broker's process target.
 */
export function resolveCodexExecutable(
  pathValue: string | undefined,
  cwd: string,
): string | undefined {
  for (const entry of (pathValue ?? '').split(delimiter)) {
    const directory = isAbsolute(entry) ? entry : resolve(cwd, entry);
    const candidate = join(directory, 'codex');
    try {
      if (!statSync(candidate).isFile()) continue;
      accessSync(candidate, fsConstants.X_OK);
      return candidate;
    } catch {
      continue;
    }
  }
  return undefined;
}

/** A listing row: name, one stage of the closed 0.157.1 set, exactly one state. */
const FEATURE_ROW =
  /^(\S+)\s+(?:stable|experimental|under development|deprecated|removed)\s+(true|false)$/u;

/**
 * Refuses a Codex review before the provider is invoked unless the installed `codex`
 * knows every name in CODEX_REVIEW_DISABLED_FEATURES and reports each one off once
 * disabled (`codex features list --disable ...`, no provider call). Reasons:
 * `executable:not-found`, `version:<status>`, `unknown-feature:<name>`,
 * `listing-malformed:<name or line>` (a row that is not `name stage true|false`, or a
 * feature listed twice), and `feature-enabled:<name>`. It returns the absolute executable
 * that both probes ran, which the review must spawn; a passing binary is remembered by
 * realpath, size, mtime, inode and version for the rest of the process.
 *
 * The check guards against version drift and an incompatible install, not against a local
 * attacker who can write a PATH entry: such an attacker already controls every command,
 * and could swap the binary between this probe and the review spawn.
 */
export function assertCodexReviewCompatibility(
  env: Readonly<Record<string, string>>,
  cwd: string,
  timeout_ms = 30_000,
): string {
  const failed = (reason: string, detail: string): never => {
    throw new Error(`MODEL_BRIDGE_CODEX_INCOMPATIBLE:${reason}:${detail}`);
  };
  const executable = resolveCodexExecutable(env['PATH'], cwd) ?? failed('executable', 'not-found');
  const run = (argv: string[]) =>
    spawnSync(executable, argv, { cwd, env, encoding: 'utf8', timeout: timeout_ms });
  const version = run(['--version']);
  if (version.error !== undefined || version.status !== 0)
    failed('version', version.error?.message ?? String(version.status));
  // A replaced or rebuilt file under the same path and version is checked again.
  const real = realpathSync(executable);
  const file = statSync(real);
  const key = [real, file.size, file.mtimeMs, file.ino, String(version.stdout).trim()].join('\0');
  if (codexCompatible.has(key)) return executable;
  const listing = run([
    'features',
    'list',
    ...CODEX_REVIEW_DISABLED_FEATURES.flatMap((feature) => ['--disable', feature]),
  ]);
  const unknown = /Unknown feature flag: (\S+)/u.exec(
    `${String(listing.stderr ?? '')}\n${String(listing.stdout ?? '')}`,
  );
  if (unknown?.[1] !== undefined) failed('unknown-feature', unknown[1]);
  if (listing.error !== undefined || listing.status !== 0)
    failed('features-list', listing.error?.message ?? String(listing.status));
  const states = new Map<string, string>();
  String(listing.stdout ?? '')
    .split('\n')
    .forEach((line, index) => {
      if (line.trim().length === 0) return;
      const match = FEATURE_ROW.exec(line.trimEnd());
      const name = match?.[1];
      const state = match?.[2];
      if (name === undefined || state === undefined)
        return failed('listing-malformed', `line-${String(index + 1)}`);
      if (states.has(name)) return failed('listing-malformed', name);
      states.set(name, state);
    });
  for (const feature of CODEX_REVIEW_DISABLED_FEATURES) {
    const state = states.get(feature);
    if (state === undefined) failed('unknown-feature', feature);
    if (state !== 'false') failed('feature-enabled', feature);
  }
  codexCompatible.add(key);
  return executable;
}

function cliResponse(
  options: ModelBridgeOptions,
  system: string,
  user: string,
  call: ModelBridgeCallOptions | undefined,
): BridgeResponse {
  const started = performance.now();
  const cli = options.provider === 'claude-cli' ? 'claude' : 'codex';
  const prompt = `[SYSTEM]\n${system}\n\n[USER]\n${user}`;
  const schema =
    call?.response_schema === undefined
      ? undefined
      : providerSchema(call.response_schema, options.provider.startsWith('codex'));
  // One private directory per review: an empty working directory, so no project or
  // ancestor instructions, settings or MCP configuration are discovered, and beside it
  // (outside the workspace) the Codex output schema file.
  const scratch = mkdtempSync(join(tmpdir(), 'devai-model-bridge-'));
  const workspace = join(scratch, 'workspace');
  let schemaPath: string | undefined;
  let result: ReturnType<typeof spawnSync>;
  let argv: string[];
  try {
    mkdirSync(workspace);
    if (cli === 'codex' && schema !== undefined && call?.response_schema !== undefined) {
      schemaPath = join(scratch, call.response_schema);
      writeFileSync(schemaPath, JSON.stringify(schema), 'utf8');
    }
    argv =
      cli === 'claude'
        ? claudeReviewArgv(options.model, schema, prompt)
        : codexReviewArgv(options.model, workspace, schemaPath, prompt);
    // Only the allowlisted host variables the agent-cli adapters admit: no provider API
    // keys, GH_TOKEN, cloud credentials or NODE_OPTIONS reach the reviewer.
    const env = agentCliEnvironment(options.provider === 'claude-cli' ? 'claude-cli' : 'codex-cli');
    // Codex: the very executable both compatibility probes ran (#321).
    const executable = cli === 'codex' ? assertCodexReviewCompatibility(env, workspace) : cli;
    result = spawnSync(executable, argv, {
      cwd: workspace,
      env,
      encoding: 'utf8',
      timeout: call?.timeout_ms ?? options.timeout_ms ?? 120_000,
      maxBuffer: call?.max_output_bytes ?? 32 * 1024 * 1024,
    });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  if (result.error !== undefined || result.status !== 0) {
    throw new Error(
      `MODEL_BRIDGE_CLI_FAILED:${cli}:${result.error?.message ?? String(result.status)}`,
    );
  }
  const stdout = String(result.stdout ?? '');
  const hostObservation = {
    argv: [...argv],
    status: result.status ?? -1,
    stdout: Buffer.from(stdout),
    stderr: Buffer.from(String(result.stderr ?? '')),
  };
  const events = hostEvents(stdout);
  const isolation = inventories(events);
  if (cli === 'claude') {
    const terminals = events.filter((event) => event['type'] === 'result');
    const envelope = terminals[0] ?? {};
    const structured = envelope['structured_output'];
    const text =
      structured === undefined
        ? typeof envelope['result'] === 'string'
          ? envelope['result']
          : ''
        : JSON.stringify(structured);
    let finish = claudeCliFinish(envelope);
    const state = transcriptState();
    for (const event of events) {
      state.identity('session', [event['session_id']]);
      state.identity('thread', [event['thread_id'], record(event['thread'])?.['id']]);
      state.identity('turn', [event['turn_id'], record(event['turn'])?.['id']]);
      if (event['type'] === 'assistant') {
        const message = record(event['message']);
        const statuses = [event['status'], message?.['status']].filter(
          (status) => status !== undefined,
        );
        if (
          message === undefined ||
          !claudeContent(message['content']) ||
          new Set(statuses).size > 1
        )
          finish = 'error';
        if (message !== undefined) {
          const phase = statuses[0] === 'in_progress' ? 'updated' : 'completed';
          state.item(
            { ...message, ...(statuses.length === 0 ? {} : { status: statuses[0] }) },
            'assistant',
            phase,
            event['message_id'],
          );
          state.identity('turn', [message['turn_id']]);
          state.identity('thread', [message['thread_id']]);
        }
      }
      if (
        (event !== envelope && unsafeEvent(event)) ||
        !['result', 'system', 'assistant'].includes(String(event['type'])) ||
        (event['type'] === 'system' &&
          (event['subtype'] !== 'init' ||
            (event['status'] !== undefined &&
              !['completed', 'success'].includes(String(event['status'])))))
      )
        finish = 'error';
    }
    if (terminals.length !== 1 || events.at(-1) !== envelope || !state.complete()) finish = 'error';
    const usage = record(envelope['usage']);
    return {
      text,
      family: options.provider,
      model: typeof envelope['model'] === 'string' ? envelope['model'] : options.model,
      usage: {
        input_tokens: Number(usage?.['input_tokens'] ?? 0),
        output_tokens: Number(usage?.['output_tokens'] ?? 0),
        cost_usd: Number(envelope['total_cost_usd'] ?? 0),
      },
      finish_reason: finish,
      latency_ms: Math.round(performance.now() - started),
      host_observation: hostObservation,
      ...(structured === undefined ? {} : { json: structured }),
      ...(isolation === undefined ? {} : { isolation }),
    };
  }
  const finals: string[] = [];
  let inputTokens = 0;
  let outputTokens = 0;
  let completed = 0;
  let failed = false;
  let threadStarts = 0;
  let turnStarts = 0;
  let sawItem = false;
  const state = transcriptState();
  for (const event of events) {
    if (unsafeEvent(event)) failed = true;
    const type = event['type'];
    state.identity('session', [event['session_id'], record(event['session'])?.['id']]);
    state.identity('thread', [event['thread_id'], record(event['thread'])?.['id']]);
    state.identity('turn', [event['turn_id'], record(event['turn'])?.['id']]);
    if (type === 'thread.started') {
      threadStarts += 1;
      state.identity('thread', [event['id']]);
      if (
        threadStarts !== 1 ||
        sawItem ||
        turnStarts > 0 ||
        finals.length > 0 ||
        !statusMatches([event, record(event['thread'])], ['in_progress'])
      )
        failed = true;
    }
    if (type === 'turn.started') {
      turnStarts += 1;
      state.identity('turn', [event['id']]);
      if (
        turnStarts !== 1 ||
        sawItem ||
        finals.length > 0 ||
        !statusMatches([event, record(event['turn'])], ['in_progress'])
      )
        failed = true;
    }
    if (
      ![
        'thread.started',
        'turn.started',
        'turn.completed',
        'item.started',
        'item.updated',
        'item.completed',
      ].includes(String(type))
    )
      failed = true;
    if (type === 'item.started' || type === 'item.updated' || type === 'item.completed') {
      sawItem = true;
      const item = record(event['item']);
      if (item === undefined || !['agent_message', 'reasoning'].includes(String(item['type'])))
        failed = true;
      if (
        !statusMatches([event, item], type === 'item.completed' ? ['completed'] : ['in_progress'])
      )
        failed = true;
      if (item !== undefined) {
        state.item(
          item,
          String(item['type']),
          type === 'item.started' ? 'started' : type === 'item.updated' ? 'updated' : 'completed',
          event['item_id'],
        );
        state.identity('session', [item['session_id'], record(item['session'])?.['id']]);
        state.identity('turn', [item['turn_id']]);
        state.identity('thread', [item['thread_id']]);
      }
      if (type === 'item.completed' && item?.['type'] === 'agent_message') {
        if (typeof item['text'] === 'string') finals.push(item['text']);
        else failed = true;
      }
    }
    if (completed > 0) failed = true;
    if (type === 'turn.completed') {
      state.identity('turn', [event['id']]);
      if (finals.length !== 1 || !state.complete()) failed = true;
      if (
        !statusMatches([event, record(event['turn'])], ['completed']) ||
        (event['finish_reason'] !== undefined && event['finish_reason'] !== 'stop') ||
        (event['terminal_reason'] !== undefined && event['terminal_reason'] !== 'completed')
      )
        failed = true;
      completed += 1;
      const usage = record(event['usage']);
      inputTokens =
        Number(usage?.['input_tokens'] ?? 0) + Number(usage?.['cached_input_tokens'] ?? 0);
      outputTokens = Number(usage?.['output_tokens'] ?? 0);
    }
  }
  const text = finals[0] ?? '';
  const projection = projectionIdentity(call?.response_schema, schema);
  return {
    text,
    family: options.provider,
    model: options.model,
    usage: { input_tokens: inputTokens, output_tokens: outputTokens, cost_usd: 0 },
    finish_reason:
      completed === 1 && finals.length === 1 && !failed && state.complete() ? 'stop' : 'error',
    latency_ms: Math.round(performance.now() - started),
    host_observation: hostObservation,
    ...(parsedJson(text, true) === undefined ? {} : { json: parsedJson(text, true) }),
    ...(projection === undefined ? {} : { projection }),
    ...(isolation === undefined ? {} : { isolation }),
  };
}

export function createModelBridge(options: ModelBridgeOptions) {
  if (options.model.trim().length === 0) throw new Error('MODEL_BRIDGE_MODEL_REQUIRED');
  return Object.freeze({
    family: options.provider,
    model: options.model,
    async complete(
      messages: { readonly system: string; readonly user: string },
      _meta: Readonly<Record<string, unknown>>,
      call?: ModelBridgeCallOptions,
    ): Promise<BridgeResponse> {
      for (const bound of [call?.timeout_ms, call?.max_output_bytes]) {
        if (bound !== undefined && (!Number.isSafeInteger(bound) || bound < 1))
          throw new Error('MODEL_BRIDGE_INVOCATION_BOUND_INVALID');
      }
      if (options.provider.endsWith('-cli'))
        return cliResponse(options, messages.system, messages.user, call);
      const started = performance.now();
      const schema =
        call?.response_schema === undefined
          ? undefined
          : providerSchema(call.response_schema, options.provider.startsWith('codex'));
      const wantsJson = call?.response_format_json === true || schema !== undefined;
      if (options.provider === 'claude') {
        const apiKey = process.env.ANTHROPIC_API_KEY;
        if (!apiKey) throw new Error('MODEL_BRIDGE_ANTHROPIC_KEY_REQUIRED');
        const { default: Anthropic } = await optionalModule(
          '@anthropic-ai/sdk',
          () => import('@anthropic-ai/sdk'),
        );
        // ADR-MDL-0010: the system prompt and the (empty) tool list are fixed when the
        // history starts; every request is derived from it and never edits it.
        const history = startHistory(messages.system, [], messages.user);
        const client = new Anthropic({ apiKey });
        const display = call?.thinking_display ?? options.thinking_display;
        const send = (model: string, primary: boolean) => {
          // Display updates belong to the requested model; a fallback runs without them and,
          // like every current model, at default sampling.
          const updates = primary && display === 'updates';
          return client.messages.create(
            {
              model,
              max_tokens: call?.max_output_tokens ?? 4096,
              ...(updates
                ? {
                    // The installed SDK types predate display "updates"; the wire shape is current.
                    thinking: { type: 'adaptive', display: 'updates' } as unknown as {
                      type: 'adaptive';
                    },
                  }
                : primary
                  ? { temperature: call?.temperature ?? 0 }
                  : {}),
              system: history.system,
              messages: history.messages.map((message) => ({
                role: 'user' as const,
                content: message.content,
              })),
              tools: [],
              ...(schema === undefined
                ? {}
                : { output_config: { format: { type: 'json_schema' as const, schema } } }),
            },
            {
              timeout: call?.timeout_ms ?? options.timeout_ms ?? 120_000,
              ...(updates && { headers: { 'anthropic-beta': THINKING_DISPLAY_UPDATES_BETA } }),
            },
          );
        };
        let response = await send(options.model, true);
        let model = options.model;
        let spent = { input: 0, output: 0 };
        let refusal: BridgeResponse['refusal'];
        if (response.stop_reason === 'refusal') {
          // Decision 6: one reroute to the registered fallback; reasoning_extraction and an
          // unregistered model are reported, never retried.
          const category = response.stop_details?.category ?? null;
          const route = refusalRoute(category, options.refusal_fallback_model, options.model);
          refusal = {
            category,
            refused_model: options.model,
            routed_to: route.kind === 'fallback' ? route.model : null,
          };
          if (route.kind === 'fallback') {
            spent = { input: response.usage.input_tokens, output: response.usage.output_tokens };
            response = await send(route.model, false);
            model = route.model;
            if (response.stop_reason === 'refusal')
              refusal = {
                ...refusal,
                terminal: { category: response.stop_details?.category ?? null, model },
              };
          }
        }
        const updates = model === options.model && display === 'updates';
        const text = response.content
          .map((part) => (part.type === 'text' ? part.text : ''))
          .join('');
        const progress = updates
          ? response.content.flatMap((part) =>
              part.type === 'thinking' && part.thinking.trim().length > 0 ? [part.thinking] : [],
            )
          : [];
        return {
          text,
          family: options.provider,
          model,
          usage: {
            input_tokens: spent.input + response.usage.input_tokens,
            output_tokens: spent.output + response.usage.output_tokens,
            cost_usd: 0,
          },
          finish_reason: apiFinish(options.provider, response),
          ...(progress.length > 0 && { progress_updates: progress }),
          ...(refusal !== undefined && { refusal }),
          latency_ms: Math.round(performance.now() - started),
          ...(parsedJson(text, wantsJson) === undefined ? {} : { json: parsedJson(text, true) }),
        };
      }
      const apiKey = process.env.OPENAI_API_KEY;
      if (!apiKey) throw new Error('MODEL_BRIDGE_OPENAI_KEY_REQUIRED');
      const { default: OpenAI } = await optionalModule('openai', () => import('openai'));
      const response = await new OpenAI({ apiKey }).chat.completions.create(
        {
          model: options.model,
          tools: [],
          tool_choice: 'none',
          max_tokens: call?.max_output_tokens ?? 4096,
          temperature: call?.temperature ?? 0,
          messages: [
            { role: 'system', content: messages.system },
            { role: 'user', content: messages.user },
          ],
          ...(schema !== undefined && call?.response_schema !== undefined
            ? {
                response_format: {
                  type: 'json_schema' as const,
                  json_schema: {
                    name: providerSchemaName(call.response_schema),
                    strict: true,
                    schema,
                  },
                },
              }
            : call?.response_format_json === true
              ? { response_format: { type: 'json_object' as const } }
              : {}),
        },
        { timeout: call?.timeout_ms ?? options.timeout_ms ?? 120_000 },
      );
      const text = response.choices[0]?.message.content ?? '';
      const projection = projectionIdentity(call?.response_schema, schema);
      return {
        text,
        family: options.provider,
        model: options.model,
        usage: {
          input_tokens: response.usage?.prompt_tokens ?? 0,
          output_tokens: response.usage?.completion_tokens ?? 0,
          cost_usd: 0,
        },
        finish_reason: apiFinish(options.provider, response),
        ...(projection === undefined ? {} : { projection }),
        latency_ms: Math.round(performance.now() - started),
        ...(parsedJson(text, wantsJson) === undefined ? {} : { json: parsedJson(text, true) }),
      };
    },
  });
}
