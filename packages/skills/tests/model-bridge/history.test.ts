import { describe, expect, it } from 'vitest';
import {
  appendHistory,
  assertAppendOnly,
  isAppendOnlyExtension,
  renderHistoryPrompt,
  startHistory,
  type HarnessHistory,
} from '../../src/model-bridge/history.js';

/**
 * ADR-MDL-0010 decision 3 (IA-003): what is passed to the model only grows. A history that
 * is not a prefix extension of the previous call is refused before any provider call.
 */
describe('append-only history', () => {
  const start = startHistory('system prompt', ['Read', 'Edit'], 'task prompt');

  it('accepts an identical history and an appended one', () => {
    const next = appendHistory(
      start,
      { role: 'assistant', content: 'done part one' },
      { role: 'user', content: 'continue' },
    );
    expect(isAppendOnlyExtension(start, start)).toBe(true);
    expect(isAppendOnlyExtension(start, next)).toBe(true);
    expect(() => assertAppendOnly(start, next)).not.toThrow();
    expect(start.messages).toHaveLength(1);
  });

  it.each<[string, (history: HarnessHistory) => HarnessHistory]>([
    ['an edited system prompt', (h) => ({ ...h, system: `${h.system} (amended)` })],
    ['a tool added mid-run', (h) => ({ ...h, tools: [...h.tools, 'Bash'] })],
    ['a tool list reordered', (h) => ({ ...h, tools: [...h.tools].reverse() })],
    [
      'an edited earlier turn',
      (h) => ({ ...h, messages: [{ role: 'user', content: 'task prompt, rewritten' }] }),
    ],
    ['a dropped earlier turn', (h) => ({ ...h, messages: h.messages.slice(1) })],
    [
      'a turn-scoped reminder deleted afterwards',
      (h) => ({ ...h, messages: h.messages.filter((message) => message.scope !== 'turn') }),
    ],
  ])('refuses %s', (_name, edit) => {
    const previous = appendHistory(
      start,
      { role: 'assistant', content: 'reply' },
      { role: 'system', content: 'reminder', scope: 'turn' },
    );
    const next = edit(previous);
    expect(isAppendOnlyExtension(previous, next)).toBe(false);
    expect(() => assertAppendOnly(previous, next)).toThrow('MODEL_BRIDGE_HISTORY_NOT_APPEND_ONLY');
  });

  it('renders an append-only extension as a byte prefix extension of the previous prompt', () => {
    const first = renderHistoryPrompt(start);
    const next = appendHistory(
      start,
      { role: 'assistant', content: 'reply' },
      { role: 'system', content: 'reminder', scope: 'turn' },
      { role: 'user', content: 'continue' },
    );
    const second = renderHistoryPrompt(next);
    expect(first).toBe('task prompt');
    expect(second.startsWith(first)).toBe(true);
    expect(second).toBe(
      'task prompt\n\n[ASSISTANT]\nreply\n\n[SYSTEM REMINDER]\nreminder\n\n[USER]\ncontinue',
    );
  });

  it('freezes what it returns, so a caller cannot edit a sent history in place', () => {
    const next = appendHistory(start, { role: 'user', content: 'more' });
    expect(Object.isFrozen(next)).toBe(true);
    expect(Object.isFrozen(next.messages)).toBe(true);
    expect(Object.isFrozen(next.messages[0])).toBe(true);
    expect(Object.isFrozen(start.tools)).toBe(true);
  });
});
