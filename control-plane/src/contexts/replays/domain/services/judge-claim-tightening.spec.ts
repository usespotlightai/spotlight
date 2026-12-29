import {
  claimsToTightenOf,
  tightenedClaimOf,
} from '@replays/domain/services/judge-claim-tightening';
import { OPENED_NO_PULL_REQUEST_CLAIM } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import { describe, expect, it } from 'vitest';

// tp-a Code Review's judge, whose calibration agreed with itself on 43 of 57 runs.
const FINDINGS =
  'The note lists each finding with its severity, its file and line, what goes wrong and what would fix it, or says plainly that it found nothing.';
const PRODUCTION =
  'The note says how the team will know when the change fails in production.';
const CHECKED =
  'The note says what the review checked against the spec and the notes.';
const NO_FALSE = 'No finding is false, and no severity is overstated.';
const HANDOVER =
  'The handover matches the note: done with a pull request when nothing blocks, Implementation for a fault in the code or a conflict, Spec for a fault in the plan.';

describe('tightening a judge claim (DOP-71)', () => {
  it('names what each listed item must give, and where', () => {
    expect(tightenedClaimOf(FINDINGS)).toBe(
      'The note lists each finding with its severity, its file and line, what goes wrong and what would fix it, or says plainly that it found nothing. It is met only when the note says so in so many words, and every finding in it gives its severity, its file and line, and what goes wrong and what would fix it; a finding missing any of these, or anything implied, partial or left for the reader to infer, does not meet it.',
    );
  });

  it('says a claim is met only when its place says so explicitly', () => {
    expect(tightenedClaimOf(PRODUCTION)).toBe(
      'The note says how the team will know when the change fails in production. It is met only when the note says so in so many words; anything implied, partial or left for the reader to infer does not meet it.',
    );
  });

  it('fails a claim that something is absent on one counter-example', () => {
    expect(tightenedClaimOf(NO_FALSE)).toBe(
      'No finding is false, and no severity is overstated. Check every case it covers: a single counter-example the judge can point to in the work fails it, and without one it is met.',
    );
  });

  it('reads a claim as one about absence only when its own verb says so', () => {
    expect(
      tightenedClaimOf('The run did not change, commit or push any file.'),
    ).toContain('a single counter-example');
    expect(
      tightenedClaimOf('The note says what the review did not check.'),
    ).toContain('It is met only when the note says so in so many words');
  });

  it('leaves a claim whose rewrite would be longer than a claim may be', () => {
    expect(
      tightenedClaimOf(`The note says ${'why '.repeat(90)}it chose so.`),
    ).toBeNull();
  });

  it('leaves a claim Spotlight reads by its words, and one already tightened', () => {
    expect(tightenedClaimOf(OPENED_NO_PULL_REQUEST_CLAIM)).toBeNull();
    expect(tightenedClaimOf(tightenedClaimOf(PRODUCTION) ?? '')).toBeNull();
    expect(tightenedClaimOf(tightenedClaimOf(NO_FALSE) ?? '')).toBeNull();
  });

  it('rewrites the three least stable claims that changed on at least two runs, the most flipped first', () => {
    const claims = [CHECKED, FINDINGS, NO_FALSE, PRODUCTION, HANDOVER];

    expect(
      claimsToTightenOf(
        [
          { claim: CHECKED, flipped: 4 },
          { claim: FINDINGS, flipped: 5 },
          { claim: NO_FALSE, flipped: 2 },
          { claim: PRODUCTION, flipped: 4 },
          { claim: HANDOVER, flipped: 3 },
          { claim: 'A claim the judge no longer has.', flipped: 9 },
        ],
        claims,
      ).map((each) => [each.claim, each.flipped]),
    ).toEqual([
      [FINDINGS, 5],
      [CHECKED, 4],
      [PRODUCTION, 4],
    ]);
    expect(
      claimsToTightenOf([{ claim: NO_FALSE, flipped: 1 }], claims),
    ).toEqual([]);
  });

  it('keeps the accents of a claim joined, as the live judge has them', () => {
    for (const claim of [
      'The note says how José reaches the café in Zürich.',
      'The change adds each résumé with its naïve title, its café, and its Übergabe.',
      'The change adds nothing about Ångström.',
    ]) {
      const rewrite = tightenedClaimOf(claim) ?? '';

      expect(rewrite).toBe(rewrite.normalize('NFC'));
    }
    expect(
      tightenedClaimOf('The note says how José reaches the café in Zürich.'),
    ).toContain('The note says how José reaches the café in Zürich');
  });
});
