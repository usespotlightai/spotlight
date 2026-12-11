import {
  explainsAll,
  outsideCauseOf,
  outsideCauseOfAnswer,
} from '@maintenance/domain/services/outside-cause';
import { describe, expect, it } from 'vitest';

describe('a correction caused outside the station (R11-P3-6, R11-P3-13)', () => {
  it('is a send-back of a head the run pushed while it held its base, once the base took work after', () => {
    expect(
      outsideCauseOf(
        ['abc1234'],
        [{ head: 'abc1234', heldBase: true, baseMovedSince: true }],
      ),
    ).toBe('base-moved');
  });

  it('is the run’s own when its head was pushed already behind its base', () => {
    expect(
      outsideCauseOf(
        ['abc1234'],
        [{ head: 'abc1234', heldBase: false, baseMovedSince: true }],
      ),
    ).toBeNull();
  });

  it('is the run’s own when the base took nothing after the push', () => {
    expect(
      outsideCauseOf(
        ['abc1234'],
        [{ head: 'abc1234', heldBase: true, baseMovedSince: false }],
      ),
    ).toBeNull();
  });

  it('is the run’s own when the head that held its base is another run’s', () => {
    expect(
      outsideCauseOf(
        ['abc1234'],
        [{ head: 'bcd2345', heldBase: true, baseMovedSince: true }],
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
