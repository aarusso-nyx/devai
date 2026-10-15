import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** ADR-MDL-0010 on the provider-API path of the model bridge (IA-004). */
const { anthropicCreate } = vi.hoisted(() => ({ anthropicCreate: vi.fn() }));
vi.mock('../../node_modules/@anthropic-ai/sdk/index.mjs', () => ({
  default: class {
    messages = { create: anthropicCreate };
  },
}));

const { createModelBridge, THINKING_DISPLAY_UPDATES_BETA } =
  await import('../../src/model-bridge/index.js');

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
