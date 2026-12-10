import {
  outsideCauseOf,
  outsideCauseOfAnswer,
} from '@maintenance/domain/services/outside-cause';
import { describe, expect, it } from 'vitest';

describe('a correction caused outside the station (R11-P3-6)', () => {
  it('is a conflict on a head that merged cleanly when pushed, so the base moved since', () => {
    expect(
      outsideCauseOf(['abc1234'], [{ conflicts: true, cleanHead: 'abc1234' }]),
    ).toBe('base-moved');
  });

  it('is the run’s own when its head never merged cleanly, so it pushed onto a base it already conflicted with', () => {
    expect(
      outsideCauseOf(['abc1234'], [{ conflicts: true, cleanHead: null }]),
    ).toBeNull();
    expect(
      outsideCauseOf(['abc1234'], [{ conflicts: true, cleanHead: 'fff0000' }]),
    ).toBeNull();
  });

  it('is the run’s own when the pull request merges cleanly now', () => {
    expect(
      outsideCauseOf(['abc1234'], [{ conflicts: false, cleanHead: 'abc1234' }]),
    ).toBeNull();
  });
});

describe('an answer to a run that stopped outside its station (R11-P3-7)', () => {
  it.each([
    'usage-limited',
    'unfetched',
    'unprepared',
    'unprovisioned',
    'start-gate-unanswered',
    'runner-lost',
  ] as const)('is caused outside the station after %s', (failure) => {
    expect(outsideCauseOfAnswer(failure)).toBe('infrastructure-stop');
  });

  it.each(['exited', 'timed-out', 'refused', 'cancelled', null] as const)(
    'is the station’s after %s',
    (failure) => {
      expect(outsideCauseOfAnswer(failure)).toBeNull();
    },
  );
});
