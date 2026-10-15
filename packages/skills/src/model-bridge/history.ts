/**
 * Append-only model history (ADR-MDL-0010 decision 3). The 5.5-generation models bind
 * thinking blocks to the conversation that produced them, so an edit to an earlier turn,
 * the system prompt or the tool list invalidates them. A history is fixed at session start
 * and only ever appended to; anything else is refused before the model is called.
 */

/** One harness message; a `turn`-scoped system message renders for the next turn only. */
export interface HarnessMessage {
  readonly role: 'user' | 'assistant' | 'system';
  readonly content: string;
  readonly scope?: 'turn';
}

/** What is passed to the model: fixed at session start, then only appended to. */
export interface HarnessHistory {
  readonly system: string;
  readonly tools: readonly string[];
  readonly messages: readonly HarnessMessage[];
}

export function startHistory(
  system: string,
  tools: readonly string[],
  first: string,
): HarnessHistory {
  return Object.freeze({
    system,
    tools: Object.freeze([...tools]),
    messages: Object.freeze([Object.freeze({ role: 'user' as const, content: first })]),
  });
}

export function appendHistory(
  history: HarnessHistory,
  ...messages: readonly HarnessMessage[]
): HarnessHistory {
  return Object.freeze({
    system: history.system,
    tools: history.tools,
    messages: Object.freeze([
      ...history.messages,
      ...messages.map((message) => Object.freeze({ ...message })),
    ]),
  });
}

function sameMessage(a: HarnessMessage, b: HarnessMessage): boolean {
  return a.role === b.role && a.content === b.content && a.scope === b.scope;
}

/**
 * Whether `next` only appends to `previous`: the same system prompt and tool list, and
 * every earlier message unchanged and in place (decision 3, preserved thinking).
 */
export function isAppendOnlyExtension(previous: HarnessHistory, next: HarnessHistory): boolean {
  return (
    previous.system === next.system &&
    previous.tools.length === next.tools.length &&
    previous.tools.every((tool, index) => next.tools[index] === tool) &&
    next.messages.length >= previous.messages.length &&
    previous.messages.every((message, index) => {
      const later = next.messages[index];
      return later !== undefined && sameMessage(message, later);
    })
  );
}

export function assertAppendOnly(previous: HarnessHistory, next: HarnessHistory): void {
  if (!isAppendOnlyExtension(previous, next)) {
    throw new Error('MODEL_BRIDGE_HISTORY_NOT_APPEND_ONLY');
  }
}

const ROLE_HEADER: Readonly<Record<HarnessMessage['role'], string>> = {
  user: '[USER]',
  assistant: '[ASSISTANT]',
  system: '[SYSTEM REMINDER]',
};

/**
 * The prompt a session-less host CLI receives for a history: the first user message
 * verbatim (the composed task prompt), then each later message under its role header.
 * Rendering an append-only extension yields a byte prefix extension.
 */
export function renderHistoryPrompt(history: HarnessHistory): string {
  const [first, ...rest] = history.messages;
  return [
    first?.content ?? '',
    ...rest.map((message) => `\n\n${ROLE_HEADER[message.role]}\n${message.content}`),
  ].join('');
}
