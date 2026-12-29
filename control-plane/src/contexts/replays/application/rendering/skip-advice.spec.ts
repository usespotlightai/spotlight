import {
  againstBar,
  calibrationCaveatText,
  judgeUnstableAdvice,
  judgeUnstableAsked,
  judgeUnstableFigures,
  noisyReason,
} from '@replays/application/rendering/skip-advice';
import { describe, expect, it } from 'vitest';

describe('againstBar', () => {
  it('shows a figure just off its bar on the side it is on, and whole percentages otherwise', () => {
    expect(againstBar(35 / 44, 0.8)).toEqual({ figure: '79.5%', bar: '80%' });
    expect(againstBar(9 / 44, 0.2)).toEqual({ figure: '20.5%', bar: '20%' });
    expect(againstBar(1 / 3, 0.2)).toEqual({ figure: '33%', bar: '20%' });
    expect(againstBar(4 / 5, 0.8)).toEqual({ figure: '80%', bar: '80%' });
    expect(againstBar(1 / 8, 0.125)).toEqual({ figure: '12.5%', bar: '12.5%' });
    expect(againstBar(1 / 20, 0.125)).toEqual({ figure: '5%', bar: '12.5%' });
  });
});

describe('calibrationCaveatText', () => {
  it('says a search ran on a reading taken under the previous judge (DOP-73)', () => {
    expect(
      calibrationCaveatText({
        kind: 'replay-previous-judge',
        measuredAt: new Date('2027-01-03T12:00:00Z'),
      }),
    ).toBe(
      "Calibrated under the previous judge: the station's judge changed since its last calibration on 2027-01-03, and Spotlight has not calibrated the new judge yet, so replay scores may track live runs differently. Start a calibration of the station to read it again.",
    );
  });

  it('says a search ran on a config with no reading of its own (DOP-73)', () => {
    expect(calibrationCaveatText({ kind: 'replay-unread' })).toMatch(
      /^Not calibrated: /,
    );
  });

  it('says a reading within sampling error of its bar is growing, and searches wait for it (DOP-74)', () => {
    expect(
      calibrationCaveatText(
        {
          kind: 'replay-borderline',
          borderlines: [{ figure: 'success', count: 13, of: 20 }],
          minSuccess: 0.7,
          maxSentBackSuccess: 0.5,
          maxDiscordance: 0.2,
        },
        'growing',
      ),
    ).toBe(
      "Calibrated with a caveat: the accepted side sits within sampling error of its bar (13 of 20 replays of first runs people accepted succeeded; Spotlight needs at least 70%). Spotlight first replays more of the set's tasks to read it again, then searches the station with any caveat that reading leaves; its replay scores may track live runs less closely than the standard asks.",
    );
  });

  it('says how many of its replays never reached the agent, if any (R11-P3-14)', () => {
    expect(
      calibrationCaveatText({
        kind: 'replay-borderline',
        borderlines: [{ figure: 'success', count: 13, of: 20 }],
        unreachedRuns: 2,
        minSuccess: 0.7,
        maxSentBackSuccess: 0.5,
        maxDiscordance: 0.2,
      }),
    ).toMatch(
      / 2 of its replays never reached the agent, so calibration leaves them out\.$/,
    );
  });

  it('says in one sentence how many sent-back runs it left out as only conflicting with their base (R11-P3-47)', () => {
    const caveat = (conflictOnlyRuns: number) =>
      calibrationCaveatText({
        kind: 'replay-borderline',
        borderlines: [{ figure: 'success', count: 13, of: 20 }],
        conflictOnlyRuns,
        minSuccess: 0.7,
        maxSentBackSuccess: 0.5,
        maxDiscordance: 0.2,
      });

    expect(caveat(4)).toMatch(
      / 4 runs were sent back only because of a base conflict. Replays don’t encounter these conflicts, so calibration leaves them out\.$/,
    );
    expect(caveat(1)).toMatch(
      / 1 run was sent back only because of a base conflict. Replays don’t encounter these conflicts, so calibration leaves it out\.$/,
    );
    expect(caveat(0)).not.toMatch(/conflict/);
  });

  it('says in one sentence how many runs it left out as coming back for reasons unrelated to their own change (R11-P3-49)', () => {
    const caveat = (unattributedRuns: number) =>
      calibrationCaveatText({
        kind: 'replay-borderline',
        borderlines: [{ figure: 'success', count: 13, of: 20 }],
        unattributedRuns,
        minSuccess: 0.7,
        maxSentBackSuccess: 0.5,
        maxDiscordance: 0.2,
      });

    expect(caveat(3)).toMatch(
      / 3 runs came back for reasons unrelated to their change, so calibration leaves them out\.$/,
    );
    expect(caveat(1)).toMatch(
      / 1 run came back for reasons unrelated to its change, so calibration leaves it out\.$/,
    );
    expect(caveat(0)).not.toMatch(/faulting/);
  });

  it('says a calibration is reading the station instead of asking for one (DOP-74)', () => {
    expect(
      calibrationCaveatText({ kind: 'replay-unread' }, 'measuring'),
    ).toMatch(
      /^Not calibrated: .* A calibration of the station is reading it now\.$/,
    );
    expect(
      calibrationCaveatText(
        {
          kind: 'replay-previous-judge',
          measuredAt: new Date('2027-01-03T12:00:00Z'),
        },
        'measuring',
      ),
    ).toMatch(
      /^Calibrated under the previous judge: .* A calibration of the station is reading it now\.$/,
    );
  });

  it('says that the calibration is paused instead of what it does next, or asking for one', () => {
    expect(
      calibrationCaveatText(
        {
          kind: 'replay-borderline',
          borderlines: [{ figure: 'success', count: 13, of: 20 }],
          minSuccess: 0.7,
          maxSentBackSuccess: 0.5,
          maxDiscordance: 0.2,
        },
        'paused',
      ),
    ).toMatch(
      /needs at least 70%\)\. The calibration that reads it again is paused; its replay scores may track/,
    );
    expect(calibrationCaveatText({ kind: 'replay-unread' }, 'paused')).toMatch(
      /^Not calibrated: .* The calibration that reads it is paused\.$/,
    );
    expect(
      calibrationCaveatText(
        {
          kind: 'replay-previous-judge',
          measuredAt: new Date('2027-01-03T12:00:00Z'),
        },
        'paused',
      ),
    ).toMatch(
      /^Calibrated under the previous judge: .* The calibration that reads it is paused\.$/,
    );
  });

  it('asks for a calibration when none measures, whatever else waits (DOP-74)', () => {
    expect(calibrationCaveatText({ kind: 'replay-unread' }, 'growing')).toMatch(
      /Start a calibration of the station to read it\.$/,
    );
  });

  it('says how noise on the pattern’s own tasks compares with the others (DOP-72)', () => {
    expect(
      calibrationCaveatText({
        kind: 'replay-noise-on-pattern',
        inside: { count: 4, of: 5 },
        outside: { count: 1, of: 13 },
        maxDiscordance: 0.2,
      }),
    ).toBe(
      "Calibrated with a caveat: two replays of the same task disagreed on 80% of the pattern's 5 own tasks and 8% of the 13 others; Spotlight allows at most 20%. The noise sits on the pattern's tasks, so a fix for the pattern may remove it; Spotlight searches anyway.",
    );
  });

  it('shows each share of that noise on its own side of the bar', () => {
    expect(
      calibrationCaveatText({
        kind: 'replay-noise-on-pattern',
        inside: { count: 9, of: 44 },
        outside: { count: 10, of: 51 },
        maxDiscordance: 0.2,
      }),
    ).toContain(
      "disagreed on 20.5% of the pattern's 44 own tasks and 19.6% of the 51 others; Spotlight allows at most 20%.",
    );
  });
});

describe('noisyReason', () => {
  it('falls back to the advice alone without counts', () => {
    expect(noisyReason(null)).toBe(
      'Replaying the same tasks with the live configuration gives inconsistent results. Spotlight can’t reliably compare configurations. Check that the station’s judge and check give consistent results for the same work.',
    );
  });
});

describe('judgeUnstableFigures (DOP-76)', () => {
  const warning = {
    kind: 'judge-unstable' as const,
    agreement: 23 / 30,
    compared: 30,
    readAt: '2026-12-04T16:35:46.889Z',
  };

  it('says the figures come from a replay older than the station’s reading', () => {
    expect(
      judgeUnstableFigures(
        { ...warning, newerAt: '2026-12-04T23:16:23.022Z' },
        [],
      ),
    ).toBe(
      "Calibration judged 30 runs twice, and the two verdicts agreed for 23 of them (77%). Spotlight needs at least 80%. These figures come from a replay that ended 2026-12-04 16:35 UTC, before the station's newer reading (2026-12-04 23:16 UTC), whose runs are not judged twice yet.",
    );
  });

  it('says the figures come from the config before the live one, and what reads the live one (DOP-77)', () => {
    const before = { ...warning, earlierConfig: true, newerAt: null };
    const figures =
      'Calibration judged 30 runs twice, and the two verdicts agreed for 23 of them (77%). Spotlight needs at least 80%. These figures come from a replay that ended 2026-12-04 16:35 UTC, under the config before the live one: the judge changed since, and no replay of the live config has judged runs twice yet.';

    expect(
      judgeUnstableAdvice({ ...before, measuring: true }, [
        { claim: 'The note names the real files.', flipped: 4 },
      ]),
    ).toEqual([
      `The station’s judge gave different verdicts for the same run. ${figures} A calibration that judges runs twice is reading it now.`,
      'Spotlight looks again once that calibration ends.',
    ]);
    expect(
      judgeUnstableFigures(
        { ...before, measuring: false, newerAt: '2027-01-04T06:13:29.634Z' },
        [],
      ),
    ).toBe(
      `${figures} The station's newer reading (2027-01-04 06:13 UTC) is not judged twice yet; Spotlight reads the judge on it once it is.`,
    );
    expect(judgeUnstableAsked({ ...before, measuring: false })).toBe(
      'Calibrate the station. Until calibration is complete, the judge evaluates each run twice.',
    );
    expect(judgeUnstableAsked(warning)).toBe(
      'Make the judge’s claims more specific.',
    );
  });

  it('says how many second verdicts are still to come, and asks for no change until they are in', () => {
    const early = {
      ...warning,
      agreement: 0,
      compared: 1,
      newerAt: null,
      pending: 23,
    };

    expect(judgeUnstableAdvice(early, [])).toEqual([
      'So far, the judge of the station gives different verdicts for the same run too often. Calibration has judged 1 run twice so far, and the two verdicts agreed for 0 of them (0%). 23 second verdicts are still to come. Spotlight needs at least 80%.',
      'Please leave the claims of the judge as they are for now: once all second verdicts are in, the station page says whether the claims need to be more exact.',
    ]);
    expect(judgeUnstableFigures({ ...early, pending: 1 }, [])).toContain(
      ' 1 second verdict is still to come.',
    );
    // A share just under the bar shows on its side of it while more is to come, too.
    expect(
      judgeUnstableFigures(
        { ...early, agreement: 35 / 44, compared: 44, pending: 2 },
        [],
      ),
    ).toBe(
      'Calibration has judged 44 runs twice so far, and the two verdicts agreed for 35 of them (79.5%). 2 second verdicts are still to come. Spotlight needs at least 80%.',
    );
  });

  it('asks for more exact claims once every second verdict is in, and on a warning raised before they were counted', () => {
    const asked = [
      'The station’s judge gave different verdicts for the same run. Calibration judged 30 runs twice, and the two verdicts agreed for 23 of them (77%). Spotlight needs at least 80%.',
      'Make the judge’s claims more specific.',
    ];

    expect(judgeUnstableAdvice({ ...warning, pending: 0 }, [])).toEqual(asked);
    expect(judgeUnstableAdvice(warning, [])).toEqual(asked);
  });

  it('asks for the calibration a changed judge waits on, also while verdicts on the config before are still to come', () => {
    const before = { ...warning, earlierConfig: true, pending: 4 };

    expect(judgeUnstableFigures(before, [])).toContain(
      '4 second verdicts are still to come.',
    );
    expect(judgeUnstableAsked({ ...before, measuring: true })).toBe(
      'Spotlight looks again once that calibration ends.',
    );
    expect(judgeUnstableAsked({ ...before, measuring: false })).toBe(
      'Calibrate the station. Until calibration is complete, the judge evaluates each run twice.',
    );
  });

  it('says nothing of age when the reading is the station’s newest', () => {
    expect(
      judgeUnstableFigures({ ...warning, newerAt: null }, []),
    ).not.toContain('newer reading');
  });
});
