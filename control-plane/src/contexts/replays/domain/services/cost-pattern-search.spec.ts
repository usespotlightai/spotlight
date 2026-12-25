import {
  catastropheBoundOf,
  controlSizingOf,
} from '@replays/domain/services/catastrophe-bound';
import {
  patternHeldOutOf,
  patternPickOf,
} from '@replays/domain/services/pattern-picks';
import {
  dropsPattern,
  patternDropOf,
  type SignalledRun,
} from '@replays/domain/services/pattern-recurrence';
import { NO_CONSTRAINTS } from '@replays/domain/services/search-picks';
import { regressionsOf } from '@replays/domain/services/search-regressions';
import type { SearchScores } from '@replays/domain/services/search-scores';
import { signTestOf } from '@replays/domain/services/sign-test';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { CandidateProof } from '@replays/domain/value-objects/candidate-proof';
import { Money } from '@replays/domain/value-objects/money.vo';
import { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

// Search 729f4399 at line r11-d: a cost pattern 2.9× its baseline, found on its 3 costliest tasks, which the seed classed station-wide.
const PATTERN_TASKS = ['05339764', '8f7197de', 'd3d4b1c7'];
const OTHER_TASKS = [
  'ba76744e',
  'be004304',
  '701f4720',
  '625965a2',
  '0ebf403c',
  'adb4ad1f',
  'c992512d',
  '7cd66d98',
  '94eb54ba',
  '83911944',
  'b7c61c7d',
];

const aimOf = (reproduced: boolean) => {
  const aim = PatternAim.of({
    code: '{"mode":"cost-outlier","amount":0.265514,"currency":"USD","times":2.94}',
    shows: 'The run alone costs $0.27 or more',
    gate: 'conditional',
    tasks: PATTERN_TASKS.map((each) => TaskId.of(each)),
    runs: [],
  });

  return reproduced
    ? aim.reproducedAs({
        tasks: 3,
        shown: 9,
        scored: 9,
        otherShown: 40,
        otherScored: 41,
        otherTasks: 18,
        unstarted: 0,
      })
    : aim;
};

const shownOn = (tasks: readonly string[], shown: boolean): SignalledRun[] =>
  tasks.map((each) => ({ taskId: TaskId.of(each), shown }));

// Every replay of the live config on opus costs over the pattern's bar.
const SEED = shownOn([...PATTERN_TASKS, ...OTHER_TASKS], true);

// The candidate's replays on haiku, as maintenance scores them against the seed's replay of each task (pattern-signal.spec): 5 of the 14 still cost too much.
const CANDIDATE = [
  ...shownOn(['05339764'], false),
  ...shownOn(['8f7197de', 'd3d4b1c7'], true),
  ...shownOn(['ba76744e', '701f4720', '7cd66d98'], true),
  ...shownOn(
    [
      'be004304',
      '625965a2',
      '0ebf403c',
      'adb4ad1f',
      'c992512d',
      '94eb54ba',
      '83911944',
      'b7c61c7d',
    ],
    false,
  ),
];

type Scored = SearchScores['candidates'][number];

const HAIKU = 'b5bf5271';

const scoredOf = (heldOut: boolean): SearchScores => {
  const scored = (name: string, seed: boolean): Scored => ({
    candidateId: CandidateId.of(name),
    searchedGain: null,
    heldOutGain: null,
    searchedPairs: null,
    heldOutPairs: null,
    searchedSignificance: seed ? null : 'within-noise',
    heldOutSignificance: null,
    regressions: regressionsOf(0, 0),
    replayId: ReplayId.of(`replay_${name}`),
    heldOutReplayId: heldOut && !seed ? ReplayId.of(`held_${name}`) : null,
    seed,
    finished: true,
    searchScore: 0.5,
    searchInterval: null,
    searchScored: 8,
    searchedTasks: 14,
    heldOutTasks: heldOut ? 9 : 0,
    observability: null,
    heldOutScore: null,
    heldOutInterval: null,
    costPerRun: 0.33,
    costAgainstSeed: null,
    comparableCost: 0.33,
    spent: Money.none('USD'),
  });

  return { seed: scored('seed', true), candidates: [scored(HAIKU, false)] };
};

// Gate (a) on the 9 held-out tasks, and no control task to tell gate (b), as at the search.
const proofOf = (wins: number): CandidateProof => ({
  candidateId: CandidateId.of(HAIKU),
  pattern: {
    ...signTestOf({ wins, losses: 0, ties: 9 - wins }, 1),
    searchedDrop: 9 / 14,
    heldOutDrop: wins / 9,
    fitted: false,
    stationWide: true,
  },
  control: catastropheBoundOf(
    [],
    controlSizingOf(0.1, 0.25, { candidate: 1, seed: 1 }),
  ),
});

describe('searching for a fix of a station-wide cost pattern (R11-P1-66)', () => {
  it('screens the fix on every searched task, not only the pattern’s 3 costliest', () => {
    const screen = patternDropOf(aimOf(true), SEED, CANDIDATE);

    expect(screen).toEqual({ tasks: 14, seedRecurs: 14, candidateRecurs: 5 });
    expect(dropsPattern(screen)).toBe(true);
    expect(
      patternHeldOutOf(
        scoredOf(false),
        new Map([[HAIKU, screen]]),
        () => true,
      ).map((each) => each.candidateId.value),
    ).toEqual([HAIKU]);
  });

  it('picks the cheaper model once its held-out replay cuts the pattern, and never declines it on the screen', () => {
    const screens = new Map([
      [HAIKU, patternDropOf(aimOf(true), SEED, CANDIDATE)],
    ]);

    expect(
      patternPickOf(scoredOf(false), screens, null, {
        ...NO_CONSTRAINTS,
        proofs: [proofOf(0)],
      }),
    ).toMatchObject({ outcome: 'declined', reason: 'inconclusive' });
    expect(
      patternPickOf(scoredOf(true), screens, null, {
        ...NO_CONSTRAINTS,
        proofs: [proofOf(9)],
      }),
    ).toEqual({ outcome: 'picked', candidateId: CandidateId.of(HAIKU) });
  });

  it('calls a screen on the pattern’s 3 tasks alone inconclusive, never a failed fix', () => {
    const screen = patternDropOf(aimOf(false), SEED, CANDIDATE);

    expect(screen.tasks).toBe(3);
    expect(
      patternPickOf(scoredOf(false), new Map([[HAIKU, screen]]), null, {
        ...NO_CONSTRAINTS,
        proofs: [proofOf(0)],
      }),
    ).toEqual({ outcome: 'declined', reason: 'inconclusive', compared: 3 });
  });
});
