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

  it('says only gate (b) for a search without a pattern, and when nothing was compared', () => {
    expect(
      proofLinesOf({
        candidateId: CandidateId.of('fix'),
        pattern: null,
        control: control(0),
      }),
    ).toEqual([
      'Gate (b), success on 0 control tasks: no loss measured (margin 0.25, needs 7 tasks at an A/A discordance of 0.11): too few tasks to tell.',
    ]);
  });
});
