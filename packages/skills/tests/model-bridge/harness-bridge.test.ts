import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** ADR-MDL-0010 on the provider-API path of the model bridge (IA-004). */
const { anthropicCreate } = vi.hoisted(() => ({ anthropicCreate: vi.fn() }));
vi.mock('../../node_modules/@anthropic-ai/sdk/index.mjs', () => ({
  default: class {
    messages = { create: anthropicCreate };
  },
}));

const {
  claudeApiHarnessOptions,
  createModelBridge,
  THINKING_DISPLAY_UPDATES_BETA,
  modelFeatures,
  refusalRoute,
} = await import('../../src/model-bridge/index.js');

function lawPolicy(name: string): unknown {
  return JSON.parse(
    readFileSync(fileURLToPath(new URL(`../../../../law/policy/${name}`, import.meta.url)), 'utf8'),
  ) as unknown;
}

const messages = { system: 'judge the evidence', user: 'evidence' };

describe('thinking display updates on the Claude API', () => {
  const original = process.env.ANTHROPIC_API_KEY;
  beforeEach(() => {
    process.env.ANTHROPIC_API_KEY = 'fixture-not-a-credential';
    anthropicCreate.mockReset();
  });
  afterEach(() => {
    if (original === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = original;
  });

  it('asks for updates with the beta header, drops sampling, and returns the progress blocks', async () => {
    anthropicCreate.mockResolvedValue({
      type: 'message',
      role: 'assistant',
      content: [
        { type: 'thinking', thinking: 'Read the evidence; checking the rubric next.' },
        { type: 'thinking', thinking: '' },
        { type: 'text', text: 'verdict' },
      ],
      usage: { input_tokens: 3, output_tokens: 4 },
      stop_reason: 'end_turn',
    });
    const bridge = createModelBridge({ provider: 'claude', model: 'claude-opus-5-5' });
    const response = await bridge.complete(messages, {}, { thinking_display: 'updates' });
    const [request, requestOptions] = anthropicCreate.mock.calls[0] as [
      Record<string, unknown>,
      { headers?: Record<string, string> },
    ];
    expect(request['thinking']).toEqual({ type: 'adaptive', display: 'updates' });
    expect(request).not.toHaveProperty('temperature');
    expect(requestOptions.headers).toEqual({ 'anthropic-beta': THINKING_DISPLAY_UPDATES_BETA });
    expect(THINKING_DISPLAY_UPDATES_BETA).toBe('thinking-display-updates-2026-08-18');
    expect(response.text).toBe('verdict');
    expect(response.progress_updates).toEqual(['Read the evidence; checking the rubric next.']);
    expect(response.finish_reason).toBe('stop');
  });

  it('leaves the request unchanged when updates are not asked for', async () => {
    anthropicCreate.mockResolvedValue({
      content: [{ type: 'text', text: 'verdict' }],
      usage: { input_tokens: 1, output_tokens: 1 },
      stop_reason: 'end_turn',
    });
    const bridge = createModelBridge({ provider: 'claude', model: 'claude-opus-4-8' });
    const response = await bridge.complete(messages, {});
    const [request, requestOptions] = anthropicCreate.mock.calls[0] as [
      Record<string, unknown>,
      Record<string, unknown>,
    ];
    expect(request).not.toHaveProperty('thinking');
    expect(request['temperature']).toBe(0);
    expect(requestOptions).not.toHaveProperty('headers');
    expect(request['system']).toBe('judge the evidence');
    expect(request['messages']).toEqual([{ role: 'user', content: 'evidence' }]);
    expect(request['tools']).toEqual([]);
    expect(response).not.toHaveProperty('progress_updates');
  });
});

/** ADR-MDL-0010 decision 6 (IA-007). */
describe('refusal routing on the Claude API', () => {
  const original = process.env.ANTHROPIC_API_KEY;
  beforeEach(() => {
    process.env.ANTHROPIC_API_KEY = 'fixture-not-a-credential';
    anthropicCreate.mockReset();
  });
  afterEach(() => {
    if (original === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = original;
  });

  const refused = (category: string | null) => ({
    content: [],
    usage: { input_tokens: 5, output_tokens: 0 },
    stop_reason: 'refusal',
    stop_details: { type: 'refusal', category, explanation: null },
  });
  const answered = {
    content: [{ type: 'text', text: 'verdict' }],
    usage: { input_tokens: 5, output_tokens: 2 },
    stop_reason: 'end_turn',
  };

  it('reroutes a non-extraction refusal once to the registered fallback', async () => {
    anthropicCreate.mockResolvedValueOnce(refused('cyber')).mockResolvedValueOnce(answered);
    const bridge = createModelBridge({
      provider: 'claude',
      model: 'claude-opus-5-5',
      refusal_fallback_model: 'claude-opus-4-8',
    });
    const response = await bridge.complete(messages, {}, { thinking_display: 'updates' });
    expect(anthropicCreate).toHaveBeenCalledTimes(2);
    const [first, second] = anthropicCreate.mock.calls.map(
      (call) => call as [Record<string, unknown>, Record<string, unknown>],
    );
    expect(first?.[0]['model']).toBe('claude-opus-5-5');
    expect(second?.[0]['model']).toBe('claude-opus-4-8');
    // Same append-only history; no display updates or sampling carried to the fallback.
    expect(second?.[0]['system']).toBe(first?.[0]['system']);
    expect(second?.[0]['messages']).toEqual(first?.[0]['messages']);
    expect(second?.[0]).not.toHaveProperty('thinking');
    expect(second?.[0]).not.toHaveProperty('temperature');
    expect(second?.[1]).not.toHaveProperty('headers');
    expect(response).toMatchObject({
      text: 'verdict',
      model: 'claude-opus-4-8',
      finish_reason: 'stop',
      refusal: {
        category: 'cyber',
        refused_model: 'claude-opus-5-5',
        routed_to: 'claude-opus-4-8',
      },
      usage: { input_tokens: 10, output_tokens: 2 },
    });
  });

  it.each([
    ['a reasoning_extraction refusal', 'reasoning_extraction', 'claude-opus-4-8'],
    ['a model with no registered fallback', 'cyber', undefined],
  ])('reports %s without retrying', async (_name, category, fallback) => {
    anthropicCreate.mockResolvedValue(refused(category));
    const bridge = createModelBridge({
      provider: 'claude',
      model: 'claude-opus-5-5',
      ...(fallback !== undefined && { refusal_fallback_model: fallback }),
    });
    const response = await bridge.complete(messages, {});
    expect(anthropicCreate).toHaveBeenCalledTimes(1);
    expect(response.finish_reason).toBe('error');
    expect(response.model).toBe('claude-opus-5-5');
    expect(response.refusal).toEqual({
      category,
      refused_model: 'claude-opus-5-5',
      routed_to: null,
    });
  });

  it('never reroutes twice: a refusing fallback ends as an error', async () => {
    anthropicCreate.mockResolvedValue(refused('bio'));
    const bridge = createModelBridge({
      provider: 'claude',
      model: 'claude-opus-5-5',
      refusal_fallback_model: 'claude-opus-4-8',
    });
    const response = await bridge.complete(messages, {});
    expect(anthropicCreate).toHaveBeenCalledTimes(2);
    expect(response.finish_reason).toBe('error');
  });

  it('keeps the fallback refusal, reasoning_extraction included, apart from the routing event', async () => {
    anthropicCreate
      .mockResolvedValueOnce(refused('cyber'))
      .mockResolvedValueOnce(refused('reasoning_extraction'));
    const bridge = createModelBridge({
      provider: 'claude',
      model: 'claude-opus-5-5',
      refusal_fallback_model: 'claude-opus-4-8',
    });
    const response = await bridge.complete(messages, {});
    expect(anthropicCreate).toHaveBeenCalledTimes(2);
    expect(response.finish_reason).toBe('error');
    expect(response.model).toBe('claude-opus-4-8');
    expect(response.refusal).toEqual({
      category: 'cyber',
      refused_model: 'claude-opus-5-5',
      routed_to: 'claude-opus-4-8',
      terminal: { category: 'reasoning_extraction', model: 'claude-opus-4-8' },
    });
  });

  it('takes the fallback from model-runtime-registry.json and routes by category', () => {
    const registry = JSON.parse(
      readFileSync(
        fileURLToPath(
          new URL('../../../../law/policy/model-runtime-registry.json', import.meta.url),
        ),
        'utf8',
      ),
    ) as unknown;
    const fallback = modelFeatures(registry, 'anthropic-api', 'claude-opus-5-5')?.refusal_fallback;
    expect(fallback).toBe('claude-opus-4-8');
    expect(refusalRoute('cyber', fallback, 'claude-opus-5-5')).toEqual({
      kind: 'fallback',
      model: 'claude-opus-4-8',
      category: 'cyber',
    });
    expect(refusalRoute(null, fallback, 'claude-opus-5-5').kind).toBe('fallback');
    expect(refusalRoute('reasoning_extraction', fallback, 'claude-opus-5-5')).toMatchObject({
      kind: 'report',
      reason: 'reasoning-extraction',
    });
    expect(refusalRoute('cyber', 'claude-opus-5-5', 'claude-opus-5-5')).toMatchObject({
      kind: 'report',
      reason: 'no-registered-fallback',
    });
    expect(refusalRoute('cyber', 'gpt-6-sol', 'claude-opus-5-5')).toEqual({
      kind: 'report',
      category: 'cyber',
      reason: 'fallback-family-mismatch',
    });
  });

  it('never sends a cross-family fallback through the Claude client', async () => {
    anthropicCreate.mockResolvedValue(refused('cyber'));
    const bridge = createModelBridge({
      provider: 'claude',
      model: 'claude-opus-5-5',
      refusal_fallback_model: 'gpt-6-sol',
    });
    const response = await bridge.complete(messages, {});
    expect(anthropicCreate).toHaveBeenCalledTimes(1);
    expect(response.finish_reason).toBe('error');
    expect(response.refusal).toEqual({
      category: 'cyber',
      refused_model: 'claude-opus-5-5',
      routed_to: null,
    });
  });
});

/** ADR-MDL-0010 decision 2 from policy: the campaign flag reaches the API request. */
describe('campaign progress_updates flag on the Claude API', () => {
  const original = process.env.ANTHROPIC_API_KEY;
  const registry = lawPolicy('model-runtime-registry.json');
  const policy = lawPolicy('campaign-execution.json') as {
    harness: { campaigns: Record<string, unknown> };
  };
  const turned = structuredClone(policy);
  turned.harness.campaigns['CMP-0042'] = { progress_updates: true };
  beforeEach(() => {
    process.env.ANTHROPIC_API_KEY = 'fixture-not-a-credential';
    anthropicCreate.mockReset();
    anthropicCreate.mockResolvedValue({
      content: [
        { type: 'thinking', thinking: 'Checked the rubric.' },
        { type: 'text', text: 'verdict' },
      ],
      usage: { input_tokens: 1, output_tokens: 1 },
      stop_reason: 'end_turn',
    });
  });
  afterEach(() => {
    if (original === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = original;
  });

  async function request(options: object) {
    const bridge = createModelBridge({ provider: 'claude', model: 'claude-opus-5-5', ...options });
    const response = await bridge.complete(messages, {});
    const [body, requestOptions] = anthropicCreate.mock.calls[0] as [
      Record<string, unknown>,
      Record<string, unknown>,
    ];
    return { body, requestOptions, response };
  }

  it('sends display updates with the beta header when the campaign turns the flag on', async () => {
    const options = claudeApiHarnessOptions(turned, registry, 'claude-opus-5-5', 'CMP-0042');
    expect(options).toEqual({
      thinking_display: 'updates',
      refusal_fallback_model: 'claude-opus-4-8',
    });
    const { body, requestOptions, response } = await request(options);
    expect(body['thinking']).toEqual({ type: 'adaptive', display: 'updates' });
    expect(body).not.toHaveProperty('temperature');
    expect(requestOptions['headers']).toEqual({ 'anthropic-beta': THINKING_DISPLAY_UPDATES_BETA });
    expect(response.progress_updates).toEqual(['Checked the rubric.']);
  });

  it('changes nothing with the flag off, for another campaign, or a model without the feature', async () => {
    for (const options of [
      claudeApiHarnessOptions(policy, registry, 'claude-opus-5-5', 'CMP-0042'),
      claudeApiHarnessOptions(turned, registry, 'claude-opus-5-5', 'CMP-0043'),
      claudeApiHarnessOptions(turned, registry, 'claude-opus-5-5'),
    ]) {
      expect(options).toEqual({ refusal_fallback_model: 'claude-opus-4-8' });
      anthropicCreate.mockClear();
      const { body, requestOptions, response } = await request(options);
      expect(body).not.toHaveProperty('thinking');
      expect(body['temperature']).toBe(0);
      expect(requestOptions).not.toHaveProperty('headers');
      expect(response).not.toHaveProperty('progress_updates');
    }
    expect(claudeApiHarnessOptions(turned, registry, 'claude-opus-4-8', 'CMP-0042')).toEqual({});
  });
});
