import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  AGENT_SUBAGENT_CAPS,
  agentCliInvocation,
  agentCliSubagentConfig,
  agentCliSubagentEnvironment,
} from '../../src/agent-cli/index.js';

/** ADR-MDL-0010 decision 5 (IA-006): host ceilings, never delegation authority. */
const policy = JSON.parse(
  readFileSync(
    fileURLToPath(new URL('../../../../law/policy/experimental-execution.json', import.meta.url)),
    'utf8',
  ),
) as {
  subagent_caps: {
    max_spawn_depth: number;
    max_concurrent_subagents: number;
    'claude-cli': Record<string, keyof typeof AGENT_SUBAGENT_CAPS>;
    'codex-cli': Record<string, keyof typeof AGENT_SUBAGENT_CAPS>;
    delegation_authority: string;
  };
};

describe('subagent caps', () => {
  const caps = policy.subagent_caps;

  it('mirror the standing experimental-execution.json entry', () => {
    expect(AGENT_SUBAGENT_CAPS).toEqual({
      max_spawn_depth: caps.max_spawn_depth,
      max_concurrent_subagents: caps.max_concurrent_subagents,
    });
    expect(caps.delegation_authority).toMatch(/^task-packet/u);
  });

  it('reach claude-cli as the environment variables the policy names', () => {
    const env = agentCliSubagentEnvironment('claude-cli');
    expect(Object.keys(env).sort()).toEqual(Object.keys(caps['claude-cli']).sort());
    for (const [name, value] of Object.entries(caps['claude-cli'])) {
      expect(env[name]).toBe(String(AGENT_SUBAGENT_CAPS[value]));
    }
    expect(agentCliSubagentConfig('claude-cli')).toEqual([]);
  });

  it('reach codex-cli as the agents config keys the policy names, inside the exact argv', () => {
    const config = agentCliSubagentConfig('codex-cli');
    for (const [key, value] of Object.entries(caps['codex-cli'])) {
      expect(config).toContain(`${key}=${String(AGENT_SUBAGENT_CAPS[value])}`);
    }
    expect(agentCliSubagentEnvironment('codex-cli')).toEqual({});
    const invocation = agentCliInvocation({
      runtime: 'codex-cli',
      model: 'gpt-6-sol',
      effort: 'high',
      worktree: '/tmp/wt',
      platform: 'linux',
    });
    const at = invocation.args.indexOf(config[1] ?? '');
    expect(invocation.args.slice(at - 1, at + 3)).toEqual(config);
    expect(invocation.args.at(-1)).toBe('-');
  });

  it('add no tool, permission or flag to the claude-cli attempt argv', () => {
    const invocation = agentCliInvocation({
      runtime: 'claude-cli',
      model: 'opus',
      effort: 'high',
      worktree: '/tmp/wt',
      platform: 'linux',
    });
    expect(invocation.args.join(' ')).not.toMatch(/agents|Agent|CLAUDE_CODE_MAX/u);
  });
});
