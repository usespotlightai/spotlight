import {
  explainsAll,
  outsideCauseOf,
  outsideCauseOfAnswer,
} from '@maintenance/domain/services/outside-cause';
import { describe, expect, it } from 'vitest';

describe('a correction caused outside the station (R11-P3-6)', () => {
  it('is a conflict on a head that merged cleanly when pushed, so the base moved since', () => {
    expect(
      outsideCauseOf(
        ['abc1234'],
        [{ conflicts: true, head: 'abc1234', cleanHead: 'abc1234' }],
      ),
    ).toBe('base-moved');
  });

  it('is the run’s own when its head never merged cleanly, so it pushed onto a base it already conflicted with', () => {
    expect(
      outsideCauseOf(
        ['abc1234'],
        [{ conflicts: true, head: 'abc1234', cleanHead: null }],
      ),
    ).toBeNull();
    expect(
      outsideCauseOf(
        ['abc1234'],
        [{ conflicts: true, head: 'abc1234', cleanHead: 'fff0000' }],
      ),
    ).toBeNull();
  });

  it('is the run’s own when it is not the head the pull request sits at, as when the run pushed again after the clean one (review thread)', () => {
    expect(
      outsideCauseOf(
        ['abc1234'],
        [{ conflicts: true, head: 'bcd2345', cleanHead: 'abc1234' }],
      ),
    ).toBeNull();
    expect(
      outsideCauseOf(
        ['bcd2345'],
        [{ conflicts: true, head: 'bcd2345', cleanHead: 'abc1234' }],
      ),
    ).toBeNull();
  });

  it('is the run’s own when the pull request merges cleanly now', () => {
    expect(
      outsideCauseOf(
        ['abc1234'],
        [{ conflicts: false, head: 'abc1234', cleanHead: 'abc1234' }],
      ),
    ).toBeNull();
  });
});

describe('an answer to a run that stopped outside its station (R11-P3-7)', () => {
  it.each(['infrastructure', 'setup'] as const)(
    'is caused outside the station after a stop in its %s',
    (stop) => {
      expect(outsideCauseOfAnswer(stop)).toBe('infrastructure-stop');
    },
  );

  it.each(['work', 'refused', 'cancelled', null] as const)(
    'is the station’s after a stop in its %s',
    (stop) => {
      expect(outsideCauseOfAnswer(stop)).toBeNull();
    },
  );
});

describe('what an outside cause explains', () => {
  it('is the whole answer to a stop, but not a send-back that may name findings beside the conflict', () => {
    expect(explainsAll('infrastructure-stop')).toBe(true);
    expect(explainsAll('base-moved')).toBe(false);
  });
});
