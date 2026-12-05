import { notSearchableText } from '@replays/application/rendering/not-searchable.text';
import { describe, expect, it } from 'vitest';

const OFF_LIVE = {
  kind: 'replay-off-live',
  shortfalls: ['discordance'],
  success: 0.75,
  discordance: 0.5,
  runs: 20,
  succeeded: 15,
  pairedTasks: 10,
  sentBackRuns: 10,
  sentBackSucceeded: 2,
  uncorrectedTasks: 10,
  sentBackTasks: 5,
  sidesRead: ['accepted', 'sent-back'],
  missedClaims: [],
  minSuccess: 0.7,
  maxSentBackSuccess: 0.3,
  maxDiscordance: 0.2,
  minSideTasks: 5,
} as const;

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
        sentBackTasks: 0,
        minSideTasks: 5,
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
        sentBackTasks: 0,
        minSideTasks: 5,
        measured: true,
      }),
    ).toMatchObject({
      reason: 'too few tasks replayed twice to calibrate: 4, 10 needed',
      todo: 'start a calibration of the station, or raise the replay_check ceiling so a replay reaches more tasks',
    });
  });

  it('asks for first runs people decided when too few were on either side to read (DOP-56, DOP-61)', () => {
    expect(
      notSearchableText({
        kind: 'replay-uncalibrated',
        pairedTasks: 17,
        minTasks: 10,
        minSideTasks: 5,
        tasks: 17,
        uncorrectedTasks: 4,
        sentBackTasks: 4,
        measured: true,
      }),
    ).toMatchObject({
      reason:
        'the replay set of the station has 17 tasks, but too few of their first runs at the station were decided to read a calibration: people accepted 4 as the first run left the work and sent back or corrected 4; Spotlight reads a side once it has 5 tasks and needs 10 across both',
      todo: 'let more tasks be decided at this station on their first run, accepted or sent back, then start a calibration of the station',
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
        sentBackTasks: 0,
        minSideTasks: 5,
        measured: true,
      }).todo,
    ).toBe(
      'let 1 more task be accepted at this station, then start a calibration of the station',
    );
  });

  it('names the figure that fell short first, and what fixes it (DOP-50)', () => {
    const offLive = OFF_LIVE;

    expect(
      notSearchableText({ ...offLive, shortfalls: ['discordance'] }),
    ).toMatchObject({
      reason:
        'replays don’t track live: A/A disagreement 50% (at most 20%), success on accepted first runs 75% (at least 70%), success on sent-back first runs 20% (at most 30%)',
      todo: 'make two replays of the same task end alike: the judge and the check of the station must give the same result for the same work, then start a calibration again',
    });
    expect(
      notSearchableText({ ...offLive, success: 0.5, shortfalls: ['success'] })
        .todo,
    ).toBe(
      'loosen the claims the judge fails on accepted work to what the team accepts, or fix what makes replays fail where live runs passed, then start a calibration again',
    );
  });

  it('says a judge stricter than the team fails work people accepted, naming the claims it fails most (DOP-61)', () => {
    expect(
      notSearchableText({
        ...OFF_LIVE,
        shortfalls: ['success'],
        success: 0.4,
        succeeded: 8,
        discordance: 0.2,
        missedClaims: [
          { claim: 'Adds tests that fail without it.', failed: 14 },
          { claim: 'Typecheck and tests pass.', failed: 6 },
        ],
      }).says,
    ).toBe(
      'Not searchable: replays don’t track live: the judge fails work people accepted (12 of 20 replays of first runs they accepted as they were; Spotlight needs at least 70% to succeed) — the claims “Adds tests that fail without it.” (failed in 14) and “Typecheck and tests pass.” (failed in 6) may be stricter than the team, success on sent-back first runs 20% (at most 30%), A/A disagreement 20% (at most 20%) — loosen the claims the judge fails on accepted work to what the team accepts, or fix what makes replays fail where live runs passed, then start a calibration again.',
    );
  });

  it('says a judge looser than the team passes work people sent back, and which side it read (DOP-61)', () => {
    expect(
      notSearchableText({
        ...OFF_LIVE,
        shortfalls: ['sent-back'],
        discordance: 0.1,
        runs: 6,
        succeeded: 5,
        uncorrectedTasks: 3,
        sentBackRuns: 54,
        sentBackSucceeded: 30,
        sentBackTasks: 27,
        sidesRead: ['sent-back'],
      }).says,
    ).toBe(
      'Not searchable: replays don’t track live: the judge passes work people sent back (30 of 54 replays of first runs they sent back or corrected succeeded; Spotlight allows at most 30%), A/A disagreement 10% (at most 20%); the reading decided on the sent-back side alone: people accepted only 3 tasks as their first run left the work, and a side needs 5 — give the judge a claim for what people send work back for, so it fails that work too, then start a calibration again.',
    );
  });
});
