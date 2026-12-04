import { notSearchableText } from '@replays/application/rendering/not-searchable.text';
import { describe, expect, it } from 'vitest';

const OFF_LIVE = {
  kind: 'replay-off-live',
  success: 0.45,
  discordance: 0.3,
  runs: 12,
  pairedTasks: 10,
  minSuccess: 0.7,
  maxDiscordance: 0.2,
} as const;

describe('what the station page says about a station it can’t search (DOP-1)', () => {
  it('names the reason as a title and what to do as its detail', () => {
    expect(notSearchableText({ kind: 'no-replay-check' })).toEqual({
      kind: 'no-replay-check',
      reason: 'The line has no replay_check block.',
      todo: 'A calibration replays the station under the ceiling of this block. Please add a replay_check block to the line.',
      blocking: true,
    });
  });

  it('tells a missing judge apart: a search still runs, on the accepted change alone', () => {
    expect(notSearchableText({ kind: 'no-judge' })).toMatchObject({
      blocking: false,
      reason: 'The station has no judge.',
    });
  });

  it('gives each figure that is out of bounds with its bound', () => {
    expect(notSearchableText(OFF_LIVE).todo).toBe(
      'Replays succeed on 45% of tasks. Minimum: 70%. Two replays of a task disagree on 30% of tasks. Maximum: 20%. Please fix what makes replays fail where live runs passed. Then start a calibration again.',
    );
    expect(notSearchableText({ ...OFF_LIVE, success: 0.8 }).todo).toMatch(
      /^Two replays of a task disagree on 30% of tasks\. Maximum: 20%\. /,
    );
    expect(notSearchableText({ ...OFF_LIVE, discordance: 0.1 }).todo).toMatch(
      /^Replays succeed on 45% of tasks\. Minimum: 70%\. Please /,
    );
  });

  it('asks for more accepted tasks when the set is too small, and for a calibration when too few were replayed twice', () => {
    expect(
      notSearchableText({
        kind: 'replay-uncalibrated',
        pairedTasks: 0,
        minTasks: 10,
        tasks: 6,
      }).todo,
    ).toBe(
      'Accepted tasks: 6 of 10 needed. Please accept more work done at this station.',
    );
    expect(
      notSearchableText({
        kind: 'replay-uncalibrated',
        pairedTasks: 4,
        minTasks: 10,
        tasks: 24,
      }),
    ).toMatchObject({
      reason: 'Too few tasks were replayed twice to calibrate.',
      todo: 'Tasks replayed twice: 4 of 10 needed. Please start a calibration of the station, or raise the ceiling of the line’s replay_check block.',
    });
  });

  it('writes no dash and no prefix in any text', () => {
    const texts = [
      notSearchableText({ kind: 'searches-off' }),
      notSearchableText({ kind: 'no-judge' }),
      notSearchableText({ kind: 'no-replay-check' }),
      notSearchableText({ kind: 'no-runs-to-replay' }),
      notSearchableText(OFF_LIVE),
    ].flatMap((each) => [each.reason, each.todo]);

    for (const text of texts) {
      expect(text).not.toMatch(/—|Not searchable/);
    }
  });
});
