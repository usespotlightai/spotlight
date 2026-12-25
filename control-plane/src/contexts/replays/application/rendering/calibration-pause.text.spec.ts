import {
  calibrationPauseText,
  calibrationPauseTodo,
} from '@replays/application/rendering/calibration-pause.text';
import { CeilingRaise } from '@replays/domain/value-objects/ceiling-raise.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { describe, expect, it } from 'vitest';

describe('calibrationPauseText', () => {
  it('says in one sentence what a paused calibration needs, and in another when it resumes', () => {
    const month = {
      kind: 'month',
      needed: Money.of(12.4, 'USD'),
      left: Money.of(3, 'USD'),
      raiseTo: Money.of(50, 'USD'),
      raise: null,
      renews: new Date('2027-01-01T00:00:00Z'),
      awaitsVerdicts: false,
    } as const;
    const ceiling = {
      kind: 'ceiling',
      raiseTo: Money.ceiling(19, 'USD'),
      ceiling: Money.ceiling(9, 'USD'),
      raise: null,
    } as const;

    expect(calibrationPauseText(month)).toBe(
      'Paused: raise the line’s monthly_ceiling to $50.00, or wait until the month renews on 2027-01-01.',
    );
    expect(calibrationPauseText({ ...month, renews: null })).toBe(
      'Paused: raise the line’s monthly_ceiling to $50.00.',
    );
    expect(
      calibrationPauseText({
        ...month,
        raise: CeilingRaise.ofMonth({
          written: null,
          needed: Money.of(50, 'USD'),
        }),
      }),
    ).toBe(
      'Paused: set the line’s monthly_ceiling to $50.00, or wait until the month renews on 2027-01-01.',
    );
    expect(calibrationPauseTodo(month)).toBe(
      'It resumes once the line’s search month has room.',
    );
    expect(calibrationPauseText(ceiling)).toBe(
      'Paused: raise its ceiling to $19.00.',
    );
    expect(calibrationPauseTodo(ceiling)).toBe(
      'It resumes once the replay_check ceiling is raised.',
    );
    expect(calibrationPauseText({ kind: 'unpriced' })).toBe(
      'Paused: its runs aren’t priced yet.',
    );
    expect(
      calibrationPauseText({
        ...month,
        raiseTo: Money.of(4, 'EUR'),
        renews: null,
      }),
    ).toBe('Paused: raise the line’s monthly_ceiling to 4.00 EUR.');
    expect(calibrationPauseText({ ...month, awaitsVerdicts: true })).toBe(
      'Paused: the line’s search month keeps room for judging replays a second time until the verdicts are in, within 2 days.',
    );
    expect(calibrationPauseTodo({ ...month, awaitsVerdicts: true })).toBe(
      'It resumes once the line’s search month has room.',
    );
  });

  it('says that it also waits for the search that measures the station', () => {
    const ceiling = {
      kind: 'ceiling',
      raiseTo: Money.ceiling(19, 'USD'),
      ceiling: Money.ceiling(9, 'USD'),
      raise: null,
    } as const;

    expect(calibrationPauseTodo(ceiling, true)).toBe(
      'It resumes once the replay_check ceiling is raised and the search is over.',
    );
    expect(calibrationPauseText({ kind: 'search' })).toBe(
      'Paused while a search measures the station.',
    );
    expect(calibrationPauseTodo({ kind: 'search' }, true)).toBe(
      'It resumes once the search is over.',
    );
  });
});
