import { describe, expect, it } from 'vitest';
import { timeSignalLine } from '@devai-nyx/skills';
import { attemptWallClockMs } from '../../src/services/experimental-dispatch/index.js';

/** ADR-MDL-0010 decision 4 (IA-005): the time-signal budget is the enforced attempt wall clock. */
describe('attempt wall clock', () => {
  const activation = { budgets: { attempt_wall_clock_minutes: 60 } } as Parameters<
    typeof attemptWallClockMs
  >[0];

  it('is the activation wall clock, narrowed by the task timeout', () => {
    expect(attemptWallClockMs(activation, {})).toBe(3_600_000);
    expect(attemptWallClockMs(activation, { timeout_ms: 90_000 })).toBe(90_000);
    expect(attemptWallClockMs(activation, { timeout_ms: 7_200_000 })).toBe(3_600_000);
  });

  it('renders as the budget of the worker time signal', () => {
    expect(timeSignalLine(42_900, attemptWallClockMs(activation, { timeout_ms: 90_000 }))).toBe(
      'elapsed 42s / budget 90s',
    );
  });
});
