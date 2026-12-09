import { proofLinesOf } from '@replays/application/rendering/candidate-proof.text';
import {
  catastropheBoundOf,
  controlSizingOf,
} from '@replays/domain/services/catastrophe-bound';
import { signTestOf } from '@replays/domain/services/sign-test';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { describe, expect, it } from 'vitest';

const TWO_A_SIDE = { candidate: 2, seed: 2 };

const control = (tasks: number) =>
  catastropheBoundOf(
    Array.from({ length: tasks }, () => ({ candidate: 1, baseline: 1 })),
    controlSizingOf(0.107, 0.25, TWO_A_SIDE),
  );

describe('proofLinesOf', () => {
  it('states the sign test with its Bonferroni alpha, the overfit flag and the bound, a sentence each', () => {
    expect(
      proofLinesOf({
        candidateId: CandidateId.of('fix'),
        pattern: {
          ...signTestOf({ wins: 6, losses: 0, ties: 1 }, 2),
          searchedDrop: 0.8,
          heldOutDrop: 0.3,
          fitted: true,
        },
        control: control(10),
      }),
    ).toEqual([
      'Gate (a), the pattern on the held-out tasks: 6 wins, 0 losses, 1 tie; one-sided sign test p = 0.016 against α = 0.05 / 2 = 0.025: passed.',
      'The pattern dropped by 80 points on the searched tasks but by 30 on the held-out tasks, less than half: it may fit the tasks its proposer saw.',
      'Gate (b), success on 10 control tasks: loss 0.00, 95% upper bound 0.13 (margin 0.25, needs 7 tasks at an A/A discordance of 0.11): held.',
    ]);
  });

  it('says which bar gate (a) held a candidate to on new tasks, and why (DOP-24)', () => {
    const linesOf = (pattern: Parameters<typeof proofLinesOf>[0]['pattern']) =>
      proofLinesOf({
        candidateId: CandidateId.of('fix'),
        pattern,
        control: control(10),
      }).slice(0, 2);
    const drops = { searchedDrop: 1, heldOutDrop: 1, fitted: false };

    expect(
      linesOf({
        wins: 2,
        losses: 0,
        ties: 0,
        pValue: 1 / 256 + 1 / 32,
        candidates: 1,
        alpha: 0.05,
        passes: true,
        bar: { kind: 'every-repeat', tasks: 2, instead: 6, repeats: 2 },
        ...drops,
      }),
    ).toEqual([
      'Gate (a), the pattern on 2 new tasks: 2 wins, 0 losses, 0 ties, a win being a task the live config showed it on in all 2 replays and the change in none; exact p ≤ 0.035 against α = 0.05: passed.',
      'Spotlight asked for 2 new tasks instead of 6: the live config showed the pattern on every replay of them, so the failure comes on every run and a task clean on all of its replays is a strong win. The bound adds the chance of passing the sign test on 6 tasks that it stands in for.',
    ]);
    expect(
      linesOf({
        ...signTestOf({ wins: 6, losses: 0, ties: 0 }, 1),
        bar: { kind: 'sign', tasks: 6, probed: 2 },
        ...drops,
      }),
    ).toEqual([
      'Gate (a), the pattern on the new tasks: 6 wins, 0 losses, 0 ties; one-sided sign test p = 0.016 against α = 0.05: passed.',
      'Spotlight waited for 6 new tasks: the live config was clean on a replay of the first 2 tasks, so the failure comes only on some runs and needs the sign test.',
    ]);
    expect(
      linesOf({
        ...signTestOf({ wins: 6, losses: 0, ties: 0 }, 1),
        bar: { kind: 'sign', tasks: 6, probed: null },
        ...drops,
      })[1],
    ).toBe(
      'Spotlight used the sign test on 6 new tasks, as the line asks: it had not seen the live config fail on every replay of fewer.',
    );
  });

  it('says gate (a) counted every held-out task of a station-wide pattern, and on which bar (DOP-52)', () => {
    const linesOf = (pattern: Parameters<typeof proofLinesOf>[0]['pattern']) =>
      proofLinesOf({
        candidateId: CandidateId.of('fix'),
        pattern,
        control: control(10),
      }).slice(0, 2);
    const drops = { searchedDrop: 1, heldOutDrop: 1, fitted: false };
    const wide =
      'The live config showed the pattern on most replays of its own tasks and of the others, so it shows across the station: gate (a) counted every held-out task instead of waiting for new ones.';

    expect(
      linesOf({
        wins: 3,
        losses: 0,
        ties: 0,
        pValue: 1 / 64,
        candidates: 1,
        alpha: 0.05,
        passes: true,
        bar: { kind: 'every-repeat', tasks: 3, instead: 3, repeats: 1 },
        stationWide: true,
        ...drops,
      }),
    ).toEqual([
      'Gate (a), the pattern on 3 held-out tasks: 3 wins, 0 losses, 0 ties, a win being a task the live config showed it on in all 1 replays and the change in none; exact p ≤ 0.016 against α = 0.05: passed.',
      `${wide} It showed on every replay of them, and the sign test cannot pass on 3 tasks, so a task clean on all of its replays counts as a win on the smaller bar.`,
    ]);
    expect(
      linesOf({
        ...signTestOf({ wins: 6, losses: 0, ties: 0 }, 1),
        stationWide: true,
        ...drops,
      }),
    ).toEqual([
      'Gate (a), the pattern on the held-out tasks: 6 wins, 0 losses, 0 ties; one-sided sign test p = 0.016 against α = 0.05: passed.',
      wide,
    ]);
  });

  it('says only gate (b) for a search without a pattern, and when nothing was compared', () => {
    expect(
      proofLinesOf({
        candidateId: CandidateId.of('fix'),
        pattern: null,
        control: control(0),
      }),
    ).toEqual([
      'Gate (b), success on 0 control tasks: no loss measured (margin 0.25, needs 7 tasks at an A/A discordance of 0.11): not enough held-out tasks to tell.',
    ]);
  });

  it('says the bound stayed over the margin when the tasks the A/A noise needs could not bound the losses (R10-26)', () => {
    expect(
      proofLinesOf({
        candidateId: CandidateId.of('fix'),
        pattern: null,
        control: catastropheBoundOf(
          [1, 1, 1, 0.5, -1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0].map((loss) => ({
            candidate: 1 - loss,
            baseline: 1,
          })),
          controlSizingOf(0.2, 0.25, { candidate: 1, seed: 3 }),
        ),
      }),
    ).toEqual([
      expect.stringMatching(
        /^Gate \(b\), success on 16 control tasks: loss 0\.16, .*needs 15 tasks.*: bound over the margin, too few tasks to tell for these losses\.$/,
      ),
    ]);
  });

  it('says the regression limit the pick held a candidate to, and nothing for a pick from before it was recorded (R11-F16)', () => {
    const lastOf = (
      regressionLimit: Parameters<typeof proofLinesOf>[0]['regressionLimit'],
    ) => {
      const lines = proofLinesOf({
        candidateId: CandidateId.of('fix'),
        pattern: null,
        control: control(10),
        regressionLimit,
      });

      return lines[lines.length - 1];
    };

    expect(lastOf({ kind: 'written', max: 0 })).toBe(
      'Regression limit: 0 tasks, as the line writes it.',
    );
    expect(lastOf({ kind: 'noise', max: 1, tasks: 16, discordance: 0.2 })).toBe(
      'Regression limit: 1 task of 16, what the station’s replay noise allows.',
    );
    expect(lastOf(null)).toBe(
      'No regression limit applied: the station’s replay noise is not measured.',
    );
    expect(lastOf(undefined)).toMatch(/^Gate \(b\)/);
  });
});
