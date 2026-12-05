import { notSearchableText } from '@replays/application/rendering/not-searchable.text';
import { describe, expect, it } from 'vitest';

describe('what the station page says about a station it can’t search (DOP-1)', () => {
  it('names the reason and what to do in one line', () => {
    expect(notSearchableText({ kind: 'no-replay-check' }).says).toBe(
      'Not searchable: the line has no replay_check — add a replay_check block to the line, so a calibration can replay the station under its ceiling.',
    );
  });

  it('tells a missing judge apart: a search still runs, on the accepted change alone', () => {
    expect(notSearchableText({ kind: 'no-judge' })).toMatchObject({
      blocking: false,
      says: 'Searches tell less apart: the station has no judge — add a judge block with claims that a good run at this station makes true.',
    });
  });

  it('asks for more accepted tasks when the set is too small, and for a calibration when too few were replayed twice', () => {
    expect(
      notSearchableText({
        kind: 'replay-uncalibrated',
        pairedTasks: 0,
        minTasks: 10,
        tasks: 6,
        uncorrectedTasks: 6,
        measured: false,
      }).todo,
    ).toBe(
      'let 4 more tasks be accepted at this station; once the replay set has 10, the next search calibrates the station by itself',
    );
    expect(
      notSearchableText({
        kind: 'replay-uncalibrated',
        pairedTasks: 4,
        minTasks: 10,
        tasks: 24,
        uncorrectedTasks: 24,
        measured: true,
      }),
    ).toMatchObject({
      reason: 'too few tasks replayed twice to calibrate: 4, 10 needed',
      todo: 'start a calibration of the station, or raise the replay_check ceiling so a replay reaches more tasks',
    });
  });

  it('asks for tasks accepted without a correction when too few were to read success on (DOP-56)', () => {
    expect(
      notSearchableText({
        kind: 'replay-uncalibrated',
        pairedTasks: 17,
        minTasks: 10,
        tasks: 17,
        uncorrectedTasks: 6,
        measured: true,
      }),
    ).toMatchObject({
      reason:
        'too few tasks accepted on their first run without a correction to read replay success: 6, 10 needed',
      todo: 'let more tasks be accepted at this station on their first run, without a correction, then start a calibration of the station',
    });
  });

  it('asks for a calibration after the set grows when one already measured too few tasks (DOP-29)', () => {
    expect(
      notSearchableText({
        kind: 'replay-uncalibrated',
        pairedTasks: 3,
        minTasks: 10,
        tasks: 9,
        uncorrectedTasks: 9,
        measured: true,
      }).todo,
    ).toBe(
      'let 1 more task be accepted at this station, then start a calibration of the station',
    );
  });

  it('names the figure that fell short first, and what fixes it (DOP-50)', () => {
    const offLive = {
      kind: 'replay-off-live',
      success: 0.75,
      discordance: 0.5,
      runs: 20,
      pairedTasks: 10,
      minSuccess: 0.7,
      maxDiscordance: 0.2,
    } as const;

    expect(
      notSearchableText({ ...offLive, shortfalls: ['discordance'] }),
    ).toMatchObject({
      reason:
        'replays don’t track live: A/A disagreement 50% (at most 20%), success 75% (at least 70%)',
      todo: 'make two replays of the same task end alike: the judge and the check of the station must give the same result for the same work, then start a calibration again',
    });
    expect(
      notSearchableText({ ...offLive, success: 0.5, shortfalls: ['success'] })
        .todo,
    ).toBe(
      'fix what makes replays fail where live runs passed, then start a calibration again',
    );
  });
});
