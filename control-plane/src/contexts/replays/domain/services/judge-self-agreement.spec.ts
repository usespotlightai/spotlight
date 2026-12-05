import {
  judgedTwiceOf,
  raisesSelfAgreement,
  selfAgreementWith,
  steadier,
} from '@replays/domain/services/judge-self-agreement';
import type {
  AddedMarks,
  ClaimSetChange,
} from '@replays/domain/services/rejudged-calibration';
import { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import { describe, expect, it } from 'vitest';

const VAGUE = 'The note says how the team will know when the change fails.';
const EXACT = `${VAGUE} It is met only when the note says so in so many words.`;
const CLAIMS = ['Does the task.', VAGUE];

const verdict = (vagueMet: boolean) =>
  JudgeVerdict.of({
    reference: true,
    claimResults: [true, vagueMet],
    claims: CLAIMS,
    passThreshold: 1,
    model: 'stub/judge',
    reasons: [],
    guidance: null,
  });

// Ten runs: the vague claim flips between the two judgings on four of them.
const PAIRS = judgedTwiceOf(
  Array.from({ length: 10 }, (_, position) => ({
    position,
    judging: { verdict: verdict(true) },
    secondJudging: { verdict: verdict(position >= 4) },
  })),
);

const TIGHTEN: ClaimSetChange = {
  added: [EXACT],
  removed: [VAGUE],
  mustHold: [],
  onMarkedRuns: true,
  tightened: [{ claim: VAGUE, rewrite: EXACT }],
};

const mark = (met: boolean): AddedMarks => ({
  results: [met],
  inapplicable: [],
});

describe('how often the judge agrees with itself (DOP-71)', () => {
  it('reads the rewrite with each judging’s own marks, on the same runs', () => {
    // The rewrite is met on the first six runs both times, and flips on one.
    const reading = selfAgreementWith(PAIRS, TIGHTEN, (position, at) =>
      mark(position < 6 || (position === 9 && at === 0)),
    );

    expect(reading).toEqual({
      before: { compared: 10, agreed: 6 },
      after: { compared: 10, agreed: 9 },
      flips: { before: 4, after: 1 },
    });
    expect(steadier(reading)).toBe(true);
    expect(raisesSelfAgreement(reading)).toBe(true);
  });

  it('leaves out a run not marked twice, from both readings', () => {
    const reading = selfAgreementWith(PAIRS, TIGHTEN, (position, at) =>
      position === 0 && at === 1 ? null : mark(true),
    );

    expect(reading).toEqual({
      before: { compared: 9, agreed: 6 },
      after: { compared: 9, agreed: 9 },
      flips: { before: 3, after: 0 },
    });
  });

  it('does not count a rewrite that flips as often as steadier', () => {
    const reading = selfAgreementWith(PAIRS, TIGHTEN, (position, at) =>
      mark(position >= 4 || at === 0),
    );

    expect(reading.flips).toEqual({ before: 4, after: 4 });
    expect(steadier(reading)).toBe(false);
    expect(raisesSelfAgreement(reading)).toBe(false);
  });

  it('pairs only runs judged twice on the same claims', () => {
    expect(
      judgedTwiceOf([
        {
          position: 0,
          judging: { verdict: verdict(true) },
          secondJudging: null,
        },
        {
          position: 1,
          judging: { verdict: verdict(true) },
          secondJudging: {
            verdict: JudgeVerdict.of({
              reference: true,
              claimResults: [true],
              claims: ['Does the task.'],
              passThreshold: 1,
              model: 'stub/judge',
              reasons: [],
              guidance: null,
            }),
          },
        },
      ]),
    ).toEqual([]);
  });
});
