import {
  catastropheBoundOf,
  controlSizingOf,
} from '@replays/domain/services/catastrophe-bound';
import {
  canaryPickOf,
  keptForGateOf,
  keptRouteOf,
  patternPickOf,
} from '@replays/domain/services/pattern-picks';
import type { PatternDrop } from '@replays/domain/services/pattern-recurrence';
import {
  NO_CONSTRAINTS,
  type PickConstraints,
} from '@replays/domain/services/search-picks';
import { regressionsOf } from '@replays/domain/services/search-regressions';
import type { SearchScores } from '@replays/domain/services/search-scores';
import { signTestOf } from '@replays/domain/services/sign-test';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { CandidateProof } from '@replays/domain/value-objects/candidate-proof';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import { describe, expect, it } from 'vitest';

const TWO_A_SIDE = { candidate: 2, seed: 2 };

type Scored = SearchScores['candidates'][number];

const scored = (name: string, over: Partial<Scored> = {}): Scored => ({
  candidateId: CandidateId.of(name),
  searchedGain: null,
  heldOutGain: null,
  searchedPairs: null,
  heldOutPairs: null,
  searchedSignificance: 'within-noise',
  heldOutSignificance: null,
  regressions: regressionsOf(0, 0),
  replayId: ReplayId.of(`replay_${name}`),
  heldOutReplayId: null,
  seed: false,
  finished: true,
  searchScore: 0.5,
  searchInterval: null,
  searchScored: 7,
  searchedTasks: 7,
  heldOutTasks: 0,
  observability: null,
  heldOutScore: null,
  heldOutInterval: null,
  costPerRun: 1,
  costAgainstSeed: null,
  comparableCost: 1,
  spent: Money.none('USD'),
  ...over,
});

const scoresOf = (...candidates: Scored[]): SearchScores => ({
  seed: scored('seed', { seed: true, searchedSignificance: null }),
  candidates,
});

const drop = (
  seedRecurs: number,
  candidateRecurs: number,
  tasks = 5,
): PatternDrop => ({
  tasks,
  seedRecurs,
  candidateRecurs,
});

const SIZING = controlSizingOf(0.1, 0.25, TWO_A_SIDE);

const held = (tasks = 10) =>
  catastropheBoundOf(
    Array.from({ length: tasks }, () => ({ candidate: 1, baseline: 1 })),
    SIZING,
  );

const proof = (
  name: string,
  wins: number,
  losses = 0,
  control = held(),
): CandidateProof => ({
  candidateId: CandidateId.of(name),
  pattern: {
    ...signTestOf({ wins, losses, ties: 1 }, 1),
    searchedDrop: 0.6,
    heldOutDrop: 0.5,
    fitted: false,
  },
  control,
});

const gated = (...proofs: CandidateProof[]): PickConstraints => ({
  ...NO_CONSTRAINTS,
  proofs,
});

const heldOut = (name: string, over: Partial<Scored> = {}): Scored =>
  scored(name, { heldOutReplayId: ReplayId.of(`held_${name}`), ...over });

describe('picking a candidate for a pattern', () => {
  it('picks the candidate whose held-out sign test is strongest, even when it succeeds no more often', () => {
    expect(
      patternPickOf(
        scoresOf(heldOut('some'), heldOut('most'), heldOut('none')),
        new Map([
          ['some', drop(4, 2)],
          ['most', drop(4, 0)],
          ['none', drop(4, 4)],
        ]),
        null,
        gated(proof('some', 5), proof('most', 7), proof('none', 0, 3)),
      ),
    ).toEqual({ outcome: 'picked', candidateId: CandidateId.of('most') });
  });

  it('breaks a tie in the sign test by the share of the seed’s recurring tasks a candidate cut', () => {
    expect(
      patternPickOf(
        scoresOf(heldOut('wide'), heldOut('narrow')),
        new Map([
          ['wide', { tasks: 8, seedRecurs: 8, candidateRecurs: 4 }],
          ['narrow', { tasks: 3, seedRecurs: 3, candidateRecurs: 0 }],
        ]),
        null,
        gated(proof('wide', 6), proof('narrow', 6)),
      ),
    ).toEqual({ outcome: 'picked', candidateId: CandidateId.of('narrow') });
  });

  it('declines a candidate the screen dropped, and one the held-out sign test does not prove', () => {
    expect(
      patternPickOf(
        scoresOf(scored('barely')),
        new Map([['barely', drop(4, 3)]]),
        null,
        gated(proof('barely', 0)),
      ),
    ).toEqual({ outcome: 'declined', reason: 'pattern-not-dropped' });
    expect(
      patternPickOf(
        scoresOf(heldOut('mixed')),
        new Map([['mixed', drop(4, 0)]]),
        null,
        gated(proof('mixed', 4, 2)),
      ),
    ).toEqual({ outcome: 'declined', reason: 'pattern-not-proven' });
  });

  it('calls a candidate inconclusive, never refuted, when its screen paired too few tasks to tell or its gate paired none (R11-P1-66)', () => {
    const noPairs: CandidateProof = {
      ...proof('fix', 0),
      pattern: {
        ...signTestOf({ wins: 0, losses: 0, ties: 0 }, 1),
        searchedDrop: null,
        heldOutDrop: null,
        fitted: false,
      },
    };

    expect(
      patternPickOf(
        scoresOf(scored('fix')),
        new Map([['fix', drop(3, 1, 3)]]),
        null,
        gated({ ...noPairs }),
      ),
    ).toEqual({ outcome: 'declined', reason: 'inconclusive', compared: 3 });
    expect(
      patternPickOf(
        scoresOf(scored('fix')),
        new Map([['fix', drop(3, 2, 3)]]),
        null,
        gated({ ...noPairs }),
      ),
    ).toEqual({ outcome: 'declined', reason: 'inconclusive', compared: 3 });
    expect(
      patternPickOf(
        scoresOf(heldOut('fix')),
        new Map([['fix', drop(4, 0)]]),
        null,
        gated(noPairs),
      ),
    ).toEqual({ outcome: 'declined', reason: 'inconclusive', compared: 0 });
  });

  it('declines a candidate that showed the pattern on as many screened tasks as the seed, however few (R11-P1-66)', () => {
    expect(
      patternPickOf(
        scoresOf(scored('fix')),
        new Map([['fix', drop(3, 3, 3)]]),
        null,
        NO_CONSTRAINTS,
      ),
    ).toEqual({ outcome: 'declined', reason: 'pattern-not-dropped' });
  });

  it('calls gate (a) inconclusive, not failed, when its tasks could not pass it even on a win each, and keeps the candidate that passed everything else (DOP-13)', () => {
    const scores = scoresOf(heldOut('right'), heldOut('broken'));
    const drops = new Map([
      ['right', drop(4, 0)],
      ['broken', drop(4, 0)],
    ]);
    const losing = catastropheBoundOf(
      Array.from({ length: 10 }, (_, at) => ({
        candidate: at < 5 ? 0 : 1,
        baseline: 1,
      })),
      SIZING,
    );
    // One win and one tie, as search a81d7bb9 held out: five wins are the fewest that pass.
    const undecided = gated(proof('right', 1), proof('broken', 1, 0, losing));

    expect(patternPickOf(scores, drops, null, undecided)).toEqual({
      outcome: 'declined',
      reason: 'inconclusive',
      compared: 1,
    });
    expect(
      keptForGateOf(scores, drops, null, undecided).map((each) => each.value),
    ).toEqual(['right']);
    expect(
      keptForGateOf(
        scoresOf(heldOut('right')),
        drops,
        null,
        gated(proof('right', 4, 2)),
      ),
    ).toEqual([]);
  });

  it('declines a proven candidate whose loss on the control tasks may reach the margin', () => {
    const broken = catastropheBoundOf(
      Array.from({ length: 10 }, (_, at) => ({
        candidate: at < 5 ? 0 : 1,
        baseline: 1,
      })),
      SIZING,
    );
    const thin = held(3);
    const scores = scoresOf(heldOut('fix'));
    const drops = new Map([['fix', drop(4, 0)]]);

    expect(
      patternPickOf(scores, drops, null, gated(proof('fix', 6, 0, broken))),
    ).toEqual({ outcome: 'declined', reason: 'catastrophic-loss' });
    // Too few held-out control tasks to tell never declines, even under a strict calibration (R10-31).
    expect(
      patternPickOf(scores, drops, null, gated(proof('fix', 6, 0, thin))),
    ).toEqual({ outcome: 'picked', candidateId: CandidateId.of('fix') });
  });

  it('keeps to the same constraints as any pick', () => {
    const scores = scoresOf(heldOut('fix'));
    const drops = new Map([['fix', drop(3, 0)]]);
    const proven = gated(proof('fix', 6));

    expect(
      patternPickOf(scores, drops, null, {
        ...proven,
        rejected: [CandidateId.of('fix')],
      }),
    ).toEqual({ outcome: 'declined', reason: 'rejected-before' });
    expect(
      patternPickOf(scores, drops, null, { ...proven, pullRequestOpen: true }),
    ).toEqual({ outcome: 'declined', reason: 'pull-request-open' });
    expect(patternPickOf(scoresOf(), new Map(), null, NO_CONSTRAINTS)).toEqual({
      outcome: 'declined',
      reason: 'no-candidate',
    });
    expect(
      patternPickOf(
        scores,
        new Map([['fix', { tasks: 0, seedRecurs: 0, candidateRecurs: 0 }]]),
        null,
        NO_CONSTRAINTS,
      ),
    ).toEqual({ outcome: 'declined', reason: 'inconclusive', compared: 0 });
  });
});

describe('the pick shape of search a81d7bb9 (DOP-13b)', () => {
  // One searched pattern task, cut; held out: one win and one tie; gate (b) held; every task succeeded on both sides.
  const shape = (observability: Scored['observability']) =>
    keptForGateOf(
      scoresOf(heldOut('ffc7b86a', { observability })),
      new Map([['ffc7b86a', { tasks: 1, seedRecurs: 1, candidateRecurs: 0 }]]),
      null,
      gated(proof('ffc7b86a', 1)),
    ).map((each) => each.value);

  it('keeps the candidate for new gate tasks once the guard does not count its fewer tool errors as hiding', () => {
    expect(
      shape({ changes: [], outcomeUnchanged: true, flagged: false }),
    ).toEqual(['ffc7b86a']);
  });
});

describe('picking a change to propose for a canary', () => {
  it('picks the candidate that succeeded most, even on a bound too few control tasks could power', () => {
    expect(
      canaryPickOf(
        scoresOf(
          heldOut('less', { heldOutScore: 0.6 }),
          heldOut('more', { heldOutScore: 0.8 }),
        ),
        null,
        {
          ...gated(
            {
              candidateId: CandidateId.of('less'),
              pattern: null,
              control: held(2),
            },
            {
              candidateId: CandidateId.of('more'),
              pattern: null,
              control: held(2),
            },
          ),
        },
      ),
    ).toEqual({ outcome: 'picked', candidateId: CandidateId.of('more') });
  });

  it('declines a change that loses badly on the control tasks, or may hide the failure', () => {
    const broken = catastropheBoundOf(
      Array.from({ length: 10 }, (_, at) => ({
        candidate: at < 5 ? 0 : 1,
        baseline: 1,
      })),
      SIZING,
    );

    expect(
      canaryPickOf(
        scoresOf(heldOut('fix')),
        null,
        gated({
          candidateId: CandidateId.of('fix'),
          pattern: null,
          control: broken,
        }),
      ),
    ).toEqual({ outcome: 'declined', reason: 'catastrophic-loss' });
    expect(
      canaryPickOf(scoresOf(heldOut('fix')), null, {
        ...gated({
          candidateId: CandidateId.of('fix'),
          pattern: null,
          control: held(),
        }),
        hiding: [
          {
            candidateId: CandidateId.of('fix'),
            findings: [
              {
                kind: 'removed-pattern-tool',
                verdict: 'needs-a-person',
                field: 'tools',
                quote: 'release-notes',
              },
            ],
          },
        ],
      }),
    ).toEqual({
      outcome: 'declined',
      reason: 'needs-a-person',
      leftToAPerson: CandidateId.of('fix'),
    });
    expect(canaryPickOf(scoresOf(), null, NO_CONSTRAINTS)).toEqual({
      outcome: 'declined',
      reason: 'no-candidate',
    });
    // A candidate that passed waits for the open config pull request (R11-P1-104).
    expect(
      canaryPickOf(scoresOf(heldOut('fix')), null, {
        ...gated({
          candidateId: CandidateId.of('fix'),
          pattern: null,
          control: held(),
        }),
        pullRequestOpen: true,
      }),
    ).toEqual({ outcome: 'declined', reason: 'pull-request-open' });
  });
});

describe('picking down the cost ladder, as search fd61b050 needed (R11-P2-75)', () => {
  const NO_REGRESSIONS_ALLOWED = ReplayThreshold.of({
    maxRegressions: 0,
    ceiling: 10,
    currency: 'USD',
    minGain: 0.05,
    ceilingSized: false,
  });

  it('passes over the cheaper model that regresses past the limit and picks the next one that holds', () => {
    const scores = scoresOf(
      heldOut('haiku', {
        comparableCost: 0.3,
        regressions: regressionsOf(2, 0),
      }),
      heldOut('sonnet', { comparableCost: 0.9 }),
    );
    const screens = new Map([
      ['haiku', drop(4, 0)],
      ['sonnet', drop(4, 1)],
    ]);

    expect(
      patternPickOf(
        scores,
        screens,
        NO_REGRESSIONS_ALLOWED,
        gated(proof('haiku', 7), proof('sonnet', 6)),
        true,
      ),
    ).toEqual({ outcome: 'picked', candidateId: CandidateId.of('sonnet') });
  });

  it('picks the cheapest model that passes, even over a stronger sign test', () => {
    const scores = scoresOf(
      heldOut('haiku', { comparableCost: 0.3 }),
      heldOut('sonnet', { comparableCost: 0.9 }),
    );
    const screens = new Map([
      ['haiku', drop(4, 1)],
      ['sonnet', drop(4, 0)],
    ]);
    const constraints = gated(proof('haiku', 5), proof('sonnet', 7));

    expect(patternPickOf(scores, screens, null, constraints, true)).toEqual({
      outcome: 'picked',
      candidateId: CandidateId.of('haiku'),
    });
    expect(patternPickOf(scores, screens, null, constraints)).toEqual({
      outcome: 'picked',
      candidateId: CandidateId.of('sonnet'),
    });
  });
});

describe('the best candidate kept when gate (a) could not be decided', () => {
  const best = CandidateId.of('fix');

  it('waits for new tasks to gate it on, also when it waited for another config pull request first, as the line says (R11-P1-104)', () => {
    expect(keptRouteOf(best, true, false)).toEqual({ kind: 'reopen-gate' });
    expect(keptRouteOf(best, true, true)).toEqual({ kind: 'reopen-gate' });
  });

  it('goes to a canary for a pattern too rare to wait for, once no other config pull request is open at the station (R11-P1-104)', () => {
    expect(keptRouteOf(best, false, true)).toEqual({
      outcome: 'declined',
      reason: 'pull-request-open',
    });
    expect(keptRouteOf(best, false, false)).toEqual({
      outcome: 'picked',
      candidateId: best,
      forCanary: true,
    });
  });

  it('leaves the pick as it is without one', () => {
    expect(keptRouteOf(null, true, true)).toBeNull();
  });
});
