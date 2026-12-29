import type { ReplayedSearchRow } from '@replays/application/ports/replayed-candidates-reader.port';
import type { RunSummary } from '@replays/application/ports/trialable-runs.port';
import {
  type ReplayedCandidatesSeen,
  replayedCandidatesView,
  type SetStandard,
} from '@replays/application/queries/views/replayed-candidate-views';
import {
  type ReplayedWorld,
  replayedWorld,
} from '@replays/application/services/replayed-candidates.fake-spec';
import {
  candidateRowOf,
  pullRequestRowOf,
} from '@replays/application/services/replays.fake-spec';
import { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import { Replay } from '@replays/domain/aggregates/replay.aggregate';
import {
  aSet,
  BY,
  candidateOf,
  later,
  NOW,
  replayedAs,
  replayFor,
  SEARCH_ID,
  STATION,
} from '@replays/domain/replays.fake-spec';
import {
  catastropheBoundOf,
  controlSizingOf,
} from '@replays/domain/services/catastrophe-bound';
import {
  DEFAULT_MIN_GAIN,
  MIN_PAIRED_TASKS,
} from '@replays/domain/services/gain-estimate';
import { scoresOf } from '@replays/domain/services/search-scores';
import { UNREAD_HEALTH } from '@replays/domain/services/set-health';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { ReplayedPeriod } from '@replays/domain/value-objects/replayed-period.vo';
import type { SearchPick } from '@replays/domain/value-objects/search-pick';
import { A_TEAM_JUDGE } from '@replays/domain/value-objects/team-judge.fake-spec';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { beforeEach, describe, expect, it } from 'vitest';

const TWO_A_SIDE = { candidate: 2, seed: 2 };

let world: ReplayedWorld;

let STANDARDS: ReadonlyMap<string, SetStandard>;

const ended = (original: number, at: string | null): RunSummary => ({
  runId: RunId.of(`original_${original}`),
  taskId: null,
  stationId: STATION.stationId,
  unreplayableReason: null,
  reason: null,
  sentBackOnly: false,
  replyToFirstAsk: null,
  title: null,
  endedAt: nonEmpty(at) ? new Date(at) : null,
});

const seenIn = (
  more: Partial<ReplayedCandidatesSeen> = {},
): ReplayedCandidatesSeen => ({
  period: ReplayedPeriod.of('30d', NOW),
  truncated: false,
  searches: [world.search],
  searchReplays: world.replays
    .filter((each) => each.searchId !== null)
    .map((each) => each.outcome()),
  sets: [world.set],
  baselines: world.replays
    .filter((each) => each.baseline)
    .map((each) => each.outcome()),
  candidates: world.candidates.map(candidateRowOf),
  pullRequests: [],
  summaries: [],
  standards: STANDARDS,
  ...more,
});

const onlySet = (more: Partial<ReplayedCandidatesSeen> = {}) => {
  const [station] = replayedCandidatesView(seenIn(more)).stations;
  const set = firstOf(station.sets);

  if (set === undefined) {
    throw new Error('no set shown');
  }

  return set;
};

const candidateNamed = (
  name: string,
  more: Partial<ReplayedCandidatesSeen> = {},
) => {
  const found = onlySet(more).candidates.find((each) => each.name === name);

  if (!found) {
    throw new Error(`no candidate ${name}`);
  }

  return found;
};

beforeEach(() => {
  world = replayedWorld();
  STANDARDS = new Map([
    [world.set.id.value, { health: UNREAD_HEALTH, minGain: DEFAULT_MIN_GAIN }],
  ]);
});

describe('replayedCandidatesView', () => {
  it('scores a searched candidate as its search scores it', () => {
    const scores = scoresOf(
      world.search,
      world.replays.map((each) => each.outcome()),
      DEFAULT_MIN_GAIN,
    );

    for (const name of ['terse', 'wordy']) {
      const shown = candidateNamed(name);
      const searched = scores.candidates.find(
        (each) => each.candidateId.value === shown.candidateId,
      );

      expect(shown).toMatchObject({
        replayId: searched?.replayId.value,
        successRate: searched?.searchScore,
        scored: searched?.searchScored,
        costPerRun: searched?.costPerRun,
        heldOut: null,
        tasks: world.search.split.searchedTasks,
        search: {
          searchId: world.search.id.value,
          state: world.search.current,
          startedAt: world.search.startedAt.toISOString(),
        },
      });
    }
  });

  it('says how the search judged its candidates, telling an inconclusive search from a decline', () => {
    const judged = (
      pick: SearchPick,
      gateStoppedFor: ReplayedSearchRow['gateStoppedFor'] = null,
    ): ReplayedSearchRow => {
      const { search } = world;

      return {
        id: search.id,
        station: search.station,
        setId: search.setId,
        startedAt: search.startedAt,
        current: search.current,
        objective: search.objective,
        aim: search.aim,
        stopReason: 'ceiling-reached',
        gateStoppedFor,
        pick,
        proposals: search.proposals,
        split: search.split,
        budget: search.budget,
        seed: search.seed,
        heldOut: search.heldOut,
      };
    };

    expect(candidateNamed('terse').search).toMatchObject({
      stopReason: world.search.stopReason,
      verdict: null,
    });
    expect(
      candidateNamed('terse', {
        searches: [
          judged({ outcome: 'declined', reason: 'inconclusive', compared: 4 }),
        ],
      }).search,
    ).toMatchObject({
      stopReason: 'ceiling-reached',
      verdict: {
        outcome: 'inconclusive',
        declined: null,
        compared: 4,
        needed: MIN_PAIRED_TASKS,
      },
    });
    expect(
      candidateNamed('terse', {
        searches: [judged({ outcome: 'declined', reason: 'no-held-out-gain' })],
      }).search?.verdict,
    ).toEqual({
      outcome: 'declined',
      declined: 'no-held-out-gain',
      compared: null,
      needed: null,
    });

    // Its gate on new tasks was stopped: it judged nothing.
    expect(
      candidateNamed('terse', {
        searches: [
          judged({ outcome: 'declined', reason: 'inconclusive' }, 'requested'),
        ],
      }).search?.verdict,
    ).toBeNull();

    const terse = world.search.proposals.find(
      (each) => each.name.value === 'terse',
    );
    const control = catastropheBoundOf(
      [],
      controlSizingOf(0.2, 0.25, TWO_A_SIDE),
    );

    expect(
      candidateNamed('terse', {
        searches: [
          judged({
            outcome: 'declined',
            reason: 'control-underpowered',
            proofs: terse
              ? [{ candidateId: terse.candidateId, pattern: null, control }]
              : [],
          }),
        ],
      }).search?.proof,
    ).toEqual({
      pattern: null,
      control: {
        tasks: 0,
        needed: 12,
        margin: 0.25,
        discordance: 0.2,
        loss: null,
        bound: null,
        verdict: 'underpowered',
      },
    });
    expect(candidateNamed('terse').search?.proof).toBeNull();
  });

  it('shows what the hiding checks kept on a candidate, and that it needs a person', () => {
    const removed = {
      kind: 'removed-pattern-tool',
      verdict: 'needs-a-person',
      field: 'tools',
      quote: 'linear',
    } as const;
    const candidates = world.candidates.map((each) =>
      each.name.value === 'terse'
        ? { ...candidateRowOf(each), hiding: [removed] }
        : candidateRowOf(each),
    );

    expect(candidateNamed('terse', { candidates }).checks).toMatchObject({
      hiding: [removed],
      needsAPerson: true,
    });
    expect(candidateNamed('wordy', { candidates }).checks).toMatchObject({
      hiding: [],
      needsAPerson: false,
    });
  });

  it('counts the regressions against the set baseline it names', () => {
    expect(candidateNamed('terse').regressions).toBe(1);
    expect(candidateNamed('wordy').regressions).toBe(0);
    expect(onlySet().baseline?.replayId).toBe('replay_seed');
  });

  it('shows the live config only as the set baseline, scored over the same tasks beside each candidate', () => {
    const set = onlySet();

    expect(set.candidates.map((each) => each.name).sort()).toEqual([
      'terse',
      'wordy',
    ]);
    expect(set.baseline).toMatchObject({
      replayId: 'replay_seed',
      state: 'finished',
      scored: 30,
      successRate: 1,
      costPerRun: 2,
      currency: 'USD',
    });
    expect(candidateNamed('terse').live).toMatchObject({
      successRate: 1,
      interval: { rate: 1, low: 1, high: 1 },
      costPerRun: 2,
      currency: 'USD',
      usage: {
        totalCost: { amount: 2, currency: 'USD' },
        meteredCost: { amount: 0, currency: 'USD' },
      },
    });
    expect(candidateNamed('terse').usageOnCompared?.runs).toBeGreaterThan(0);
    expect(candidateNamed('terse').usageChangeOverLive?.totalCost).toEqual({
      amount:
        (candidateNamed('terse').usageOnCompared?.totalCost?.amount ?? 0) - 2,
      currency: 'USD',
    });
    expect(candidateNamed('wordy').regressions).toBe(0);
  });

  it('ranks a set’s candidates by their gain against live, those without one last', () => {
    const gains = onlySet().candidates.map(
      (each) => each.gainOverLive?.gain ?? null,
    );
    const known = gains.filter((each) => each !== null);

    expect(known.length).toBeGreaterThan(0);

    expect(known).toEqual([...known].sort((one, other) => other - one));
    expect(gains.slice(known.length).every((each) => each === null)).toBe(true);
  });

  it('draws the set’s chart in the baseline’s currency and says where each point goes on it', () => {
    const set = onlySet();

    expect(set.chartCurrency).toBe('USD');
    expect(set.baseline?.chartStatus).toBe('priced');
    expect(candidateNamed('terse').chartStatus).toBe('priced');
  });

  it('tells the health of the set from its oldest and newest run ends and its last addition', () => {
    expect(
      onlySet({
        summaries: [
          ended(0, '2026-08-03T10:00:00.000Z'),
          ended(1, '2026-09-28T16:20:00.000Z'),
          ended(2, '2026-07-14T10:00:00.000Z'),
          ended(3, null),
        ],
      }).health,
    ).toEqual({
      tasks: 10,
      runs: 10,
      oldestRunEndedAt: '2026-07-14T10:00:00.000Z',
      newestRunEndedAt: '2026-09-28T16:20:00.000Z',
      lastAddedAt: NOW.toISOString(),
      noise: null,
      saturation: null,
      judge: null,
      checks: null,
      oracle: null,
      minGain: DEFAULT_MIN_GAIN,
    });
    expect(onlySet().health).toMatchObject({
      oldestRunEndedAt: null,
      newestRunEndedAt: null,
    });
  });

  it('shows the baseline’s cost in its own currency, apart from the candidate’s', () => {
    const euros = replayedAs(
      Replay.start({
        judge: A_TEAM_JUDGE,
        id: ReplayId.of('replay_euros'),
        set: world.set.snapshot,
        candidate: candidateOf('live').asReplayed,
        baseline: true,
        ceiling: Money.ceiling(100, 'EUR'),
        at: later(5),
        by: BY,
      }),
      () => 'completed',
      4,
      'EUR',
    );

    expect(
      candidateNamed('terse', { baselines: [euros.outcome()] }),
    ).toMatchObject({
      currency: 'USD',
      live: { successRate: 1, costPerRun: 4, currency: 'EUR' },
    });
  });

  it('shows a held-out score apart from the search score, as the search scores it', () => {
    world = replayedWorld(true);
    const searched = scoresOf(
      world.search,
      world.replays.map((each) => each.outcome()),
      DEFAULT_MIN_GAIN,
    ).candidates.find((each) => each.candidateId.value === 'candidate_terse');

    expect(searched?.heldOutScore).toBe(1);
    expect(candidateNamed('terse').heldOut).toMatchObject({
      replayId: searched?.heldOutReplayId?.value,
      score: searched?.heldOutScore,
      tasks: world.search.split.heldOutTasks,
      runs: world.search.split.heldOut.length,
    });
  });

  it('links a searched candidate to the pull request picking it opened', () => {
    const picked = ConfigPullRequest.pick({
      id: ConfigPullRequestId.of('pr_1'),
      searchId: SEARCH_ID,
      candidateId: CandidateId.of('candidate_terse'),
      station: STATION,
      stationKey: 'build',
      candidateName: CandidateName.rehydrate('terse'),
      lineKey: 'delivery',
      source: {
        repository: Repository.of('acme/platform'),
        path: 'teams/core/delivery.tf',
      },
      at: NOW,
      by: BY,
    });
    expect(
      candidateNamed('terse', { pullRequests: [pullRequestRowOf(picked)] })
        .pullRequest?.id,
    ).toBe('pr_1');
    expect(
      candidateNamed('wordy', { pullRequests: [pullRequestRowOf(picked)] })
        .pullRequest,
    ).toBeNull();
  });

  it('sets the seed beside each searched candidate, scored on the same searched runs as its search scores it', () => {
    const { seed } = scoresOf(
      world.search,
      world.replays.map((each) => each.outcome()),
      DEFAULT_MIN_GAIN,
    );

    expect(candidateNamed('terse').search?.seed).toMatchObject({
      successRate: seed.searchScore,
      costPerRun: seed.costPerRun,
      scored: seed.searchScored,
      chartStatus: 'priced',
    });
    expect(candidateNamed('terse').search?.seed.scored).toBe(
      world.search.split.searched.length * 3,
    );
  });

  it('rates a candidate on the compared runs beside the baseline, apart from its overall rate', () => {
    const partial = replayedAs(
      replayFor(aSet(5), 'replay_partial', 'candidate_live', null, true, 3),
      () => 'completed',
      2,
    );
    const shown = candidateNamed('terse', { baselines: [partial.outcome()] });

    expect(shown).toMatchObject({
      successRate: 6 / 7,
      scored: 7,
      compared: 3,
      successRateOnCompared: 2 / 3,
      costPerRunOnCompared: 1,
      regressions: 1,
      live: { successRate: 1, costPerRun: 2, currency: 'USD' },
      shown: {
        basis: 'compared',
        costBasis: 'compared',
        successRate: 2 / 3,
        liveSuccessRate: 1,
        runs: 3,
        costPerRun: 1,
        liveCostPerRun: 2,
      },
    });
  });

  it('shows both costs on the priced tasks when a run of the baseline has no price', () => {
    const unpriced = replayedAs(
      replayFor(world.set, 'replay_partial', 'candidate_live', null, true),
      () => 'completed',
      (original) => (original === 'original_0' ? null : 2),
    );

    expect(
      candidateNamed('terse', { baselines: [unpriced.outcome()] }).shown,
    ).toMatchObject({ costPerRun: 1, liveCostPerRun: 2 });
  });

  it('counts distinct tasks apart from runs', () => {
    expect(candidateNamed('terse')).toMatchObject({
      tasks: world.search.split.searchedTasks,
      runs: world.search.split.searched.length,
    });
  });

  it('shows nothing for a set with no candidate in the period', () => {
    expect(
      replayedCandidatesView({
        period: ReplayedPeriod.of('30d', NOW),
        truncated: true,
        searches: [],
        searchReplays: [],
        sets: [world.set],
        baselines: world.replays.map((each) => each.outcome()),
        candidates: world.candidates.map(candidateRowOf),
        pullRequests: [],
        summaries: [],
        standards: STANDARDS,
      }),
    ).toMatchObject({ truncated: true, stations: [] });
  });
});
