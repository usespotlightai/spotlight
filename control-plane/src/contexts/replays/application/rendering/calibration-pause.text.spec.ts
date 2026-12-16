import {
  calibrationPauseText,
  calibrationPauseTodo,
} from '@replays/application/rendering/calibration-pause.text';
import { Money } from '@replays/domain/value-objects/money.vo';
import { describe, expect, it } from 'vitest';

describe('calibrationPauseText', () => {
  it('says in one sentence what a paused calibration needs, and in another when it resumes', () => {
    const month = {
      kind: 'month',
      needed: Money.of(12.4, 'USD'),
      left: Money.of(3, 'USD'),
    } as const;
    const ceiling = {
      kind: 'ceiling',
      raiseTo: Money.ceiling(19, 'USD'),
      ceiling: Money.ceiling(9, 'USD'),
      raise: null,
    } as const;

    expect(calibrationPauseText(month)).toBe('Paused: needs $12.40 more.');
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
        needed: Money.of(4, 'EUR'),
      }),
    ).toBe('Paused: needs 4.00 EUR more.');
  });
});
