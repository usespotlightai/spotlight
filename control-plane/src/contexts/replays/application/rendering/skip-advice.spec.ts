import {
  calibrationCaveatText,
  judgeUnstableFigures,
  noisyReason,
} from '@replays/application/rendering/skip-advice';
import { describe, expect, it } from 'vitest';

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
});

describe('noisyReason', () => {
  it('falls back to the advice alone without counts', () => {
    expect(noisyReason(null)).toBe(
      'Two replays of the live config on the same task disagree too often, so Spotlight cannot tell configs apart on the replay set. Please make two replays of the same task end alike: the judge and the check of the station must give the same result for the same work.',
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

  it('says nothing of age when the reading is the station’s newest', () => {
    expect(
      judgeUnstableFigures({ ...warning, newerAt: null }, []),
    ).not.toContain('newer reading');
  });
});
