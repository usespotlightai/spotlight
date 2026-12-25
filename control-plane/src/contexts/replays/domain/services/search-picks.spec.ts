import {
  catastropheBoundOf,
  controlSizingOf,
} from '@replays/domain/services/catastrophe-bound';
import type { GainEstimate } from '@replays/domain/services/gain-estimate';
import {
  autoPickOf,
  NO_CONSTRAINTS,
  routedPickOf,
} from '@replays/domain/services/search-picks';
import { regressionsOf } from '@replays/domain/services/search-regressions';
import type { SearchScores } from '@replays/domain/services/search-scores';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import type { SearchPick } from '@replays/domain/value-objects/search-pick';
import { describe, expect, it } from 'vitest';

const TWO_A_SIDE = { candidate: 2, seed: 2 };

type Scored = SearchScores['candidates'][number];

const gain = (
  significance: GainEstimate['significance'],
  tasks = 6,
): GainEstimate => ({
  gain: significance === 'better' ? 0.3 : 0,
  low: significance === 'better' ? 0.1 : -0.1,
  high: 0.4,
  significance,
  minGain: 0.05,
  tasks,
});

const costing = (candidate: number) => ({ candidate, baseline: 1, tasks: 6 });

const scored = (name: string, over: Partial<Scored> = {}): Scored => ({
  candidateId: CandidateId.of(name),
  searchedGain: gain('better'),
  heldOutGain: gain('better'),
  searchedPairs: null,
  heldOutPairs: null,
  searchedTasks: 6,
  heldOutTasks: 6,
  searchedSignificance: 'better',
  heldOutSignificance: 'better',
  regressions: regressionsOf(0, 0),
  observability: null,
  replayId: ReplayId.of(`replay_${name}`),
  heldOutReplayId: ReplayId.of(`held_out_${name}`),
  seed: false,
  finished: true,
  searchScore: 0.8,
  searchInterval: null,
  searchScored: 7,
  heldOutScore: 0.8,
  heldOutInterval: null,
  costPerRun: 1,
  costAgainstSeed: costing(1),
  comparableCost: 0,
  spent: Money.none('USD'),
  ...over,
});

const SEED = scored('seed', {
  seed: true,
  searchedGain: null,
  heldOutGain: null,
  searchedSignificance: null,
  heldOutSignificance: null,
  heldOutReplayId: null,
  searchScore: 0.5,
  heldOutScore: 0.5,
  costPerRun: 1,
  costAgainstSeed: null,
});

const THRESHOLD = ReplayThreshold.of({
  maxRegressions: 1,
  ceiling: 10,
  currency: 'USD',
  minGain: 0.05,
});

const scoresOf = (...candidates: Scored[]): SearchScores => ({
  seed: SEED,
  candidates,
});

describe('autoPickOf', () => {
  it('calls it inconclusive, not a decline, when no candidate was compared on as many tasks as the gate needs', () => {
    const unfinished = (name: string, tasks: number) =>
      scored(name, {
        finished: false,
        searchedGain: null,
        heldOutGain: null,
        searchedSignificance: null,
        heldOutSignificance: null,
        heldOutReplayId: null,
        heldOutScore: null,
        searchedTasks: tasks,
        heldOutTasks: 0,
      });

    expect(
      autoPickOf(
        scoresOf(
          unfinished('runbook-sync', 4),
          unfinished('runbook-verify', 3),
        ),
        'success',
        THRESHOLD,
        NO_CONSTRAINTS,
      ),
    ).toEqual({ outcome: 'declined', reason: 'inconclusive', compared: 4 });
    expect(
      autoPickOf(
        scoresOf(
          scored('thin', {
            heldOutSignificance: 'within-noise',
            heldOutTasks: 3,
          }),
        ),
        'success',
        THRESHOLD,
        NO_CONSTRAINTS,
      ),
    ).toEqual({ outcome: 'declined', reason: 'inconclusive', compared: 3 });
  });

  it('declines as not better once one candidate was compared on enough tasks', () => {
    expect(
      autoPickOf(
        scoresOf(
          scored('thin', {
            heldOutSignificance: 'within-noise',
            heldOutTasks: 3,
          }),
          scored('flat', { heldOutSignificance: 'within-noise' }),
        ),
        'success',
        THRESHOLD,
        NO_CONSTRAINTS,
      ),
    ).toEqual({ outcome: 'declined', reason: 'no-held-out-gain' });
    expect(
      autoPickOf(scoresOf(), 'success', THRESHOLD, NO_CONSTRAINTS),
    ).toEqual({ outcome: 'declined', reason: 'no-candidate' });
  });

  it('picks the top-ranked candidate that beat the live config on the held-out tasks', () => {
    expect(
      autoPickOf(
        scoresOf(
          scored('good', { heldOutScore: 0.8 }),
          scored('best', { heldOutScore: 0.9 }),
        ),
        'success',
        THRESHOLD,
        NO_CONSTRAINTS,
      ),
    ).toEqual({ outcome: 'picked', candidateId: CandidateId.of('best') });
  });

  it('declines, for every objective, a candidate whose loss on enough control tasks reaches the margin, and never one on too few tasks (R10-31)', () => {
    const sizing = controlSizingOf(0.1, 0.25, TWO_A_SIDE);
    const proofOf = (losses: readonly number[]) => ({
      candidateId: CandidateId.of('best'),
      pattern: null,
      control: catastropheBoundOf(
        losses.map((loss) => ({ candidate: 1 - loss, baseline: 1 })),
        sizing,
      ),
    });
    const pick = (losses: readonly number[]) =>
      autoPickOf(
        scoresOf(scored('best', { heldOutScore: 0.9 })),
        'success',
        THRESHOLD,
        { ...NO_CONSTRAINTS, proofs: [proofOf(losses)] },
      );

    expect(pick(Array(10).fill(0))).toEqual({
      outcome: 'picked',
      candidateId: CandidateId.of('best'),
    });
    expect(pick([1, 1, 1, 0, 0, 0, 0, 0, 0, 0])).toEqual({
      outcome: 'declined',
      reason: 'catastrophic-loss',
    });
    expect(pick([1, 1, 0])).toMatchObject({ outcome: 'picked' });
    expect(pick([0, 0])).toMatchObject({ outcome: 'picked' });
  });

  describe('routedPickOf', () => {
    const sizing = controlSizingOf(0.1, 0.25, TWO_A_SIDE);
    const picked = (losses: readonly number[]): SearchPick => ({
      outcome: 'picked',
      candidateId: CandidateId.of('best'),
      proofs: [
        {
          candidateId: CandidateId.of('best'),
          pattern: null,
          control: catastropheBoundOf(
            losses.map((loss) => ({ candidate: 1 - loss, baseline: 1 })),
            sizing,
          ),
        },
      ],
    });

    it('sends a pick whose control had too few held-out tasks to tell on as a canary proposal (R10-31)', () => {
      expect(routedPickOf(picked([0, 0, 0]), false)).toMatchObject({
        forCanary: true,
        controlUntold: true,
      });
      expect(routedPickOf(picked([1, 1, 0]), false)).toMatchObject({
        forCanary: true,
        controlUntold: true,
      });
    });

    it('leaves a pick of a search only a canary proves as it is: its control is only noted', () => {
      expect(routedPickOf(picked([0, 0, 0]), true)).toEqual(picked([0, 0, 0]));
    });

    it('leaves a pick whose control held, and a decline, as they are', () => {
      expect(routedPickOf(picked(Array(10).fill(0)), false)).not.toHaveProperty(
        'forCanary',
      );
      expect(
        routedPickOf({ outcome: 'declined', reason: 'no-candidate' }, false),
      ).toEqual({ outcome: 'declined', reason: 'no-candidate' });
    });
  });

  it('takes the next passing candidate when a person rejected the config of the best one before', () => {
    expect(
      autoPickOf(
        scoresOf(
          scored('good', { heldOutScore: 0.8 }),
          scored('best', { heldOutScore: 0.9 }),
        ),
        'success',
        THRESHOLD,
        { ...NO_CONSTRAINTS, rejected: [CandidateId.of('best')] },
      ),
    ).toEqual({ outcome: 'picked', candidateId: CandidateId.of('good') });
  });

  it('declines as rejected before when a person rejected the config of every passing candidate', () => {
    expect(
      autoPickOf(
        scoresOf(
          scored('best', { heldOutScore: 0.9 }),
          scored('flat', { heldOutSignificance: 'within-noise' }),
        ),
        'success',
        THRESHOLD,
        { ...NO_CONSTRAINTS, rejected: [CandidateId.of('best')] },
      ),
    ).toEqual({ outcome: 'declined', reason: 'rejected-before' });
  });

  it('declines a passing candidate while a config pull request of the station is open', () => {
    expect(
      autoPickOf(scoresOf(scored('best')), 'success', THRESHOLD, {
        ...NO_CONSTRAINTS,
        pullRequestOpen: true,
      }),
    ).toEqual({ outcome: 'declined', reason: 'pull-request-open' });
    expect(
      autoPickOf(
        scoresOf(scored('flat', { heldOutSignificance: 'within-noise' })),
        'success',
        THRESHOLD,
        { ...NO_CONSTRAINTS, pullRequestOpen: true },
      ),
    ).toEqual({ outcome: 'declined', reason: 'no-held-out-gain' });
  });

  it('declines when the station of the search is gone', () => {
    expect(
      autoPickOf(scoresOf(scored('best')), 'success', THRESHOLD, {
        ...NO_CONSTRAINTS,
        stationGone: true,
      }),
    ).toEqual({ outcome: 'declined', reason: 'station-gone' });
  });

  it('declines when no candidate was held out', () => {
    expect(
      autoPickOf(
        scoresOf(scored('searched only', { heldOutScore: null })),
        'success',
        THRESHOLD,
        NO_CONSTRAINTS,
      ),
    ).toEqual({ outcome: 'declined', reason: 'no-candidate' });
    expect(
      autoPickOf(scoresOf(), 'success', THRESHOLD, NO_CONSTRAINTS),
    ).toEqual({
      outcome: 'declined',
      reason: 'no-candidate',
    });
  });

  it('declines a candidate whose held-out gain is within noise or worse', () => {
    for (const significance of ['within-noise', 'worse'] as const) {
      expect(
        autoPickOf(
          scoresOf(scored('flat', { heldOutSignificance: significance })),
          'success',
          THRESHOLD,
          NO_CONSTRAINTS,
        ),
      ).toEqual({ outcome: 'declined', reason: 'no-held-out-gain' });
    }
  });

  it('declines a candidate over the regression limit of the line', () => {
    expect(
      autoPickOf(
        scoresOf(scored('regressing', { regressions: regressionsOf(1, 1) })),
        'success',
        THRESHOLD,
        NO_CONSTRAINTS,
      ),
    ).toEqual({ outcome: 'declined', reason: 'over-regression-limit' });
    expect(
      autoPickOf(
        scoresOf(scored('regressing', { regressions: regressionsOf(1, 1) })),
        'success',
        null,
        NO_CONSTRAINTS,
      ),
    ).toEqual({ outcome: 'picked', candidateId: CandidateId.of('regressing') });
  });

  it('declines a candidate likely overfit, with too few held-out tasks to tell', () => {
    expect(
      autoPickOf(
        scoresOf(scored('thin', { heldOutGain: gain('better', 2) })),
        'success',
        THRESHOLD,
        NO_CONSTRAINTS,
      ),
    ).toEqual({ outcome: 'declined', reason: 'likely-overfit' });
  });

  it('passes over a failing top candidate to the next one that passes every gate', () => {
    expect(
      autoPickOf(
        scoresOf(
          scored('top', {
            heldOutScore: 0.95,
            regressions: regressionsOf(2, 0),
          }),
          scored('next', { heldOutScore: 0.85 }),
        ),
        'success',
        THRESHOLD,
        NO_CONSTRAINTS,
      ),
    ).toEqual({ outcome: 'picked', candidateId: CandidateId.of('next') });
  });

  it('says why the top candidate failed when none passes', () => {
    expect(
      autoPickOf(
        scoresOf(
          scored('top', {
            heldOutScore: 0.95,
            regressions: regressionsOf(2, 0),
          }),
          scored('next', {
            heldOutScore: 0.6,
            heldOutSignificance: 'within-noise',
          }),
        ),
        'success',
        THRESHOLD,
        NO_CONSTRAINTS,
      ),
    ).toEqual({ outcome: 'declined', reason: 'over-regression-limit' });
  });

  it('for less cost, picks a candidate that did as well on the held-out tasks and costs less per run than the live config', () => {
    const cheaper = scored('cheaper', {
      heldOutSignificance: 'within-noise',
      searchedGain: gain('within-noise'),
      heldOutGain: gain('within-noise'),
      costAgainstSeed: costing(0.5),
    });

    expect(
      autoPickOf(scoresOf(cheaper), 'cost', THRESHOLD, NO_CONSTRAINTS),
    ).toEqual({
      outcome: 'picked',
      candidateId: CandidateId.of('cheaper'),
    });
  });

  it('for less cost, declines a candidate that costs as much, or did worse on the held-out tasks', () => {
    for (const candidate of [
      scored('same price', {
        heldOutSignificance: 'within-noise',
        costAgainstSeed: costing(1),
      }),
      scored('worse', {
        heldOutSignificance: 'worse',
        costAgainstSeed: costing(0.5),
      }),
      scored('worse and unpriced', {
        heldOutSignificance: 'worse',
        costAgainstSeed: null,
      }),
    ]) {
      expect(
        autoPickOf(scoresOf(candidate), 'cost', THRESHOLD, NO_CONSTRAINTS),
      ).toEqual({
        outcome: 'declined',
        reason: 'not-cheaper',
      });
    }
  });

  it('for less cost, says the cost is not known, not that no candidate did better, when a missing price kept it from being compared', () => {
    const unpriced = { costPerRun: null, costAgainstSeed: null };
    const notHeldOut = {
      heldOutSignificance: null,
      heldOutGain: null,
      heldOutReplayId: null,
      heldOutScore: null,
      searchedSignificance: 'within-noise' as const,
    };
    const pickOf = (...candidates: Scored[]) =>
      autoPickOf(scoresOf(...candidates), 'cost', THRESHOLD, NO_CONSTRAINTS);

    expect(pickOf(scored('unpriced', unpriced))).toEqual({
      outcome: 'declined',
      reason: 'cost-unmeasured',
    });
    expect(
      pickOf(
        scored('dearer', { ...notHeldOut, costAgainstSeed: costing(2) }),
        scored('unpriced', { ...notHeldOut, ...unpriced }),
      ),
    ).toEqual({ outcome: 'declined', reason: 'cost-unmeasured' });
    expect(
      pickOf(
        scored('dearer', { ...notHeldOut, costAgainstSeed: costing(2) }),
        scored('worse', {
          ...notHeldOut,
          ...unpriced,
          searchedSignificance: 'worse',
        }),
      ),
    ).toEqual({ outcome: 'declined', reason: 'no-candidate' });
  });

  it('leaves to a person a candidate the observability guard or a hiding check flagged, and picks the next one that passes', () => {
    const flagged = scored('quiet', {
      heldOutScore: 0.9,
      observability: { changes: [], outcomeUnchanged: true, flagged: true },
    });
    const removedTool = scored('fewer-tools', { heldOutScore: 0.85 });

    expect(
      autoPickOf(scoresOf(flagged), 'success', THRESHOLD, NO_CONSTRAINTS),
    ).toEqual({
      outcome: 'declined',
      reason: 'needs-a-person',
      leftToAPerson: CandidateId.of('quiet'),
    });
    // A person closed its config before, while the live config stayed the same: it is not handed back (R11-P3-25).
    expect(
      autoPickOf(scoresOf(flagged), 'success', THRESHOLD, {
        ...NO_CONSTRAINTS,
        rejected: [CandidateId.of('quiet')],
      }),
    ).toEqual({ outcome: 'declined', reason: 'needs-a-person' });
    expect(
      autoPickOf(scoresOf(removedTool), 'success', THRESHOLD, {
        ...NO_CONSTRAINTS,
        hiding: [
          {
            candidateId: CandidateId.of('fewer-tools'),
            findings: [
              {
                kind: 'removed-pattern-tool',
                verdict: 'needs-a-person',
                field: 'tools',
                quote: 'linear',
              },
            ],
          },
        ],
      }),
    ).toEqual({
      outcome: 'declined',
      reason: 'needs-a-person',
      leftToAPerson: CandidateId.of('fewer-tools'),
    });
    expect(
      autoPickOf(
        scoresOf(flagged, scored('good', { heldOutScore: 0.8 })),
        'success',
        THRESHOLD,
        NO_CONSTRAINTS,
      ),
    ).toEqual({ outcome: 'picked', candidateId: CandidateId.of('good') });
  });

  it('declines for the gain first when a flagged candidate did not beat the live config either', () => {
    expect(
      autoPickOf(
        scoresOf(
          scored('quiet', {
            heldOutSignificance: 'within-noise',
            observability: {
              changes: [],
              outcomeUnchanged: true,
              flagged: true,
            },
          }),
        ),
        'success',
        THRESHOLD,
        NO_CONSTRAINTS,
      ),
    ).toEqual({ outcome: 'declined', reason: 'no-held-out-gain' });
  });
});
