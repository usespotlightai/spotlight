import {
  calibrationCaveatText,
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
