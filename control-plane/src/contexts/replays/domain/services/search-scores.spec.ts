import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import {
  aSearch,
  aSet,
  endOf,
  FINGERPRINT,
  later,
  measuresOf,
  NOW,
  PASSED,
  REFERENCE_MET,
  replayedAs,
  replayFor,
  runIds,
  searchRunIds,
  slots,
} from '@replays/domain/replays.fake-spec';
import { frontierOf } from '@replays/domain/services/frontier';
import { leftToAPerson } from '@replays/domain/services/hiding-checks';
import { canaryPickOf } from '@replays/domain/services/pattern-picks';
import {
  autoPickOf,
  NO_CONSTRAINTS,
} from '@replays/domain/services/search-picks';
import {
  changesAmong,
  costsPerRunOf,
  type ScoredSearch,
  scoresOf,
} from '@replays/domain/services/search-scores';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { EntryMeasures } from '@replays/domain/value-objects/entry-measures.vo';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { SearchObjective } from '@replays/domain/value-objects/search-objective';
import type { StationChange } from '@replays/domain/value-objects/station-changes.vo';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';

const SET = aSet(10);

const RUN_ONE = RunId.of('search_run_1');

const searchWith = (
  objective: SearchObjective = 'success',
  set = SET,
): Search => {
  const ids = searchRunIds();

  return aSearch({ set, objective })
    .recordReplayEndState(
      ReplayId.of('replay_seed'),
      'finished',
      { spent: Money.of(10, 'USD'), unpriced: 0 },
      NOW,
      ids,
      true,
    )
    .acceptProposal(
      RUN_ONE,
      {
        candidateId: CandidateId.of('candidate_terse'),
        name: CandidateName.searched('terse'),
        replayId: ReplayId.of('replay_terse'),
      },
      null,
    )
    .acceptProposal(
      RUN_ONE,
      {
        candidateId: CandidateId.of('candidate_wordy'),
        name: CandidateName.searched('wordy'),
        replayId: ReplayId.of('replay_wordy'),
      },
      null,
    );
};

describe('scoresOf', () => {
  it('scores the seed on the searched tasks and, apart, on the held-out ones, from its one full-set replay', () => {
    const search = searchWith();
    const heldOut = new Set(search.split.heldOutRuns.map((each) => each.value));
    const seed = replayedAs(
      replayFor(SET, 'replay_seed', 'candidate_live', null, true),
      (original) => (heldOut.has(original) ? 'failed' : 'completed'),
      2,
    );

    const scores = scoresOf(search, [seed.outcome()], 0.05);

    expect(scores.seed.seed).toBe(true);
    expect(scores.seed.finished).toBe(true);
    expect(scores.seed.searchScore).toBe(1);
    expect(scores.seed.searchScored).toBe(search.split.searched.length);
    expect(scores.seed.heldOutScore).toBe(0);
    expect(scores.seed.costPerRun).toBe(2);
    expect(scores.seed.spent.amount).toBe(20);
  });

  it('scores each candidate on its search replay, with no held-out score until its held-out replay finished', () => {
    const search = searchWith();
    const terse = replayedAs(
      replayFor(
        SET,
        'replay_terse',
        'candidate_terse',
        search.split.searchedRuns,
      ),
      (original) => (original === 'original_0' ? 'failed' : 'completed'),
    );
    const wordy = replayFor(
      SET,
      'replay_wordy',
      'candidate_wordy',
      search.split.searchedRuns,
    );

    const scores = scoresOf(search, [terse.outcome(), wordy.outcome()], 0.05);
    const [first, second] = scores.candidates;
    const searched = search.split.searched.length;
    const failedOne = search.split.searchedRuns.some(
      (each) => each.value === 'original_0',
    );

    expect(first.candidateId.value).toBe('candidate_terse');
    expect(first.finished).toBe(true);
    expect(first.searchScored).toBe(searched);
    expect(first.searchScore).toBeCloseTo(
      failedOne ? (searched - 1) / searched : 1,
    );
    expect(first.heldOutScore).toBeNull();
    expect(first.costPerRun).toBe(1);
    expect(second.finished).toBe(false);
    expect(second.searchScore).toBeNull();
    expect(second.costPerRun).toBeNull();
    expect(scores.seed.searchScore).toBeNull();
    expect(scores.seed.finished).toBe(false);
  });

  it('tallies each candidate’s side-by-side verdicts against the seed, and none for the seed itself or a candidate not yet replayed', () => {
    const search = searchWith();
    const seed = replayedAs(
      replayFor(SET, 'replay_seed', 'candidate_live', null, true),
      () => 'completed',
    );
    const terse = replayedAs(
      replayFor(
        SET,
        'replay_terse',
        'candidate_terse',
        search.split.searchedRuns,
        false,
        1,
        undefined,
        'replay_seed',
      ),
      () => 'completed',
    );

    const scores = scoresOf(search, [seed.outcome(), terse.outcome()], 0.05);
    const [first, second] = scores.candidates;

    expect(scores.seed.searchedPairs).toBeNull();
    expect(first.searchedPairs).toEqual({ wins: 0, losses: 0, ties: 0 });
    expect(first.heldOutPairs).toBeNull();
    expect(second.searchedPairs).toBeNull();
  });

  it('shows a held-out score once the candidate’s held-out replay finished, and feeds the frontier', () => {
    const ids = searchRunIds();
    let search = searchWith()
      .recordRunEnd(RUN_ONE, { failed: false, started: true }, later(1), ids)
      .recordAgentSpend(RUN_ONE, ModelSpent.of([], 0), later(1), ids)
      .recordReplayEndState(
        ReplayId.of('replay_terse'),
        'finished',
        { spent: Money.of(1, 'USD'), unpriced: 0 },
        later(2),
        ids,
        true,
      )
      .recordReplayEndState(
        ReplayId.of('replay_wordy'),
        'finished',
        { spent: Money.of(1, 'USD'), unpriced: 0 },
        later(2),
        ids,
        true,
      );

    for (let more = 2; more <= search.budget.iterations; more += 1) {
      const active = present(search.activeRun);

      search = search
        .recordRunEnd(active, { failed: false, started: true }, later(3), ids)
        .recordAgentSpend(active, ModelSpent.of([], 0), later(3), ids);
    }

    expect(search.current).toBe('holding-out');

    const seed = replayedAs(
      replayFor(SET, 'replay_seed', 'candidate_live', null, true),
      () => 'completed',
      3,
    );
    const terse = replayedAs(
      replayFor(
        SET,
        'replay_terse',
        'candidate_terse',
        search.split.searchedRuns,
      ),
      () => 'completed',
    );
    const wordy = replayedAs(
      replayFor(
        SET,
        'replay_wordy',
        'candidate_wordy',
        search.split.searchedRuns,
      ),
      () => 'failed',
      0.5,
    );
    let heldOutCount = 0;

    search = search.heldOutFrom(
      scoresOf(
        search,
        [seed.outcome(), terse.outcome(), wordy.outcome()],
        0.05,
      ),
      () => ReplayId.of(`held_out_${++heldOutCount}`),
      later(4),
    );

    expect(
      search.heldOut.map((each) => [
        each.candidateId.value,
        each.replay.replayId.value,
      ]),
    ).toEqual([
      ['candidate_terse', 'held_out_1'],
      ['candidate_wordy', 'held_out_2'],
    ]);

    const heldOutTerse = replayedAs(
      replayFor(SET, 'held_out_1', 'candidate_terse', search.split.heldOutRuns),
      () => 'completed',
    );

    const scores = scoresOf(
      search,
      [
        seed.outcome(),
        terse.outcome(),
        wordy.outcome(),
        heldOutTerse.outcome(),
      ],
      0.05,
    );
    const terseScores = scores.candidates.find(
      (each) => each.candidateId.value === 'candidate_terse',
    );

    expect(terseScores?.heldOutScore).toBe(1);
    expect(terseScores?.heldOutReplayId?.value).toBe('held_out_1');
    expect(terseScores?.spent.amount).toBe(10);
    expect(
      frontierOf([scores.seed, ...scores.candidates], 'success').map(
        (each) => each.candidateId.value,
      ),
    ).toEqual(['candidate_wordy', 'candidate_terse', 'candidate_live']);
  });

  it('names no cost per run where a run went unpriced or was priced in another currency', () => {
    const search = searchWith();
    const unpriced = replayedAs(
      replayFor(
        SET,
        'replay_terse',
        'candidate_terse',
        search.split.searchedRuns,
      ),
      () => 'completed',
      null,
    );
    const elsewhere = replayedAs(
      replayFor(
        SET,
        'replay_wordy',
        'candidate_wordy',
        search.split.searchedRuns,
      ),
      () => 'completed',
      1,
      'EUR',
    );
    const [terse, wordy] = scoresOf(
      search,
      [unpriced.outcome(), elsewhere.outcome()],
      0.05,
    ).candidates;

    expect(terse.searchScore).toBe(1);
    expect(terse.costPerRun).toBeNull();
    expect(wordy.searchScore).toBe(1);
    expect(wordy.costPerRun).toBeNull();
  });

  it('scores a candidate only on the searched runs, though its replay ran others', () => {
    const search = searchWith();
    const stray = replayedAs(
      replayFor(SET, 'replay_terse', 'candidate_terse', null),
      (original) =>
        search.split.heldOutRuns.some((each) => each.value === original)
          ? 'failed'
          : 'completed',
    );
    const [terse] = scoresOf(search, [stray.outcome()], 0.05).candidates;

    expect(terse.searchScore).toBe(1);
    expect(terse.searchScored).toBe(search.split.searched.length);
    expect(terse.spent.amount).toBe(search.split.searched.length);
  });
});

describe('a search for less cost whose seed has runs without a price', () => {
  const COSTED = aSet(20);

  // Both candidates finished and no iteration is left, so it holds out.
  const holdingOut = (): Search => {
    const ids = searchRunIds();
    let search = searchWith('cost', COSTED)
      .recordRunEnd(RUN_ONE, { failed: false, started: true }, later(1), ids)
      .recordAgentSpend(RUN_ONE, ModelSpent.of([], 0), later(1), ids);

    for (const id of ['replay_terse', 'replay_wordy']) {
      search = search.recordReplayEndState(
        ReplayId.of(id),
        'finished',
        { spent: Money.of(1, 'USD'), unpriced: 0 },
        later(2),
        ids,
        true,
      );
    }
    for (let more = 2; more <= search.budget.iterations; more += 1) {
      const active = present(search.activeRun);

      search = search
        .recordRunEnd(active, { failed: false, started: true }, later(3), ids)
        .recordAgentSpend(active, ModelSpent.of([], 0), later(3), ids);
    }

    expect(search.current).toBe('holding-out');

    return search;
  };

  const scoresWith = (search: Search, unpricedTasks: number) => {
    const { searchedRuns } = search.split;
    const unpriced = searchedRuns
      .slice(0, unpricedTasks)
      .map((each) => each.value);
    const candidate = (name: string, cost: number) =>
      replayedAs(
        replayFor(COSTED, `replay_${name}`, `candidate_${name}`, searchedRuns),
        () => 'completed',
        cost,
      ).outcome();
    const seed = replayedAs(
      replayFor(COSTED, 'replay_seed', 'candidate_live', null, true),
      () => 'completed',
      (original) => (unpriced.includes(original) ? null : 2),
    ).outcome();

    return scoresOf(
      search,
      [seed, candidate('terse', 1), candidate('wordy', 3)],
      0.05,
    );
  };

  const heldOutOf = (search: Search, unpricedTasks: number) => {
    let count = 0;

    return search
      .heldOutFrom(
        scoresWith(search, unpricedTasks),
        () => ReplayId.of(`held_out_${++count}`),
        later(4),
      )
      .heldOut.map((each) => each.candidateId.value);
  };

  it('holds out only the cheaper candidate though one run of the seed has no price', () => {
    const search = holdingOut();
    const scores = scoresWith(search, 1);

    expect(scores.seed.costPerRun).toBeNull();
    expect(costsPerRunOf(scores, CandidateId.of('candidate_terse'))).toEqual({
      candidate: 1,
      live: 2,
    });
    expect(heldOutOf(search, 1)).toEqual(['candidate_terse']);
    expect(heldOutOf(search, 0)).toEqual(['candidate_terse']);
  });

  it('holds out none, and says the cost is not known, when no run of the seed has a price', () => {
    const search = holdingOut();
    const all = search.split.searchedRuns.length;

    expect(heldOutOf(search, all)).toEqual([]);
    expect(
      autoPickOf(scoresWith(search, all), 'cost', null, NO_CONSTRAINTS),
    ).toEqual({ outcome: 'declined', reason: 'cost-unmeasured' });
  });

  it('ranks candidates by their cost over the seed on the same tasks, or by their own cost when none compares with it', () => {
    const search = holdingOut();
    const costs = (unpricedTasks: number) => {
      const { seed, candidates } = scoresWith(search, unpricedTasks);

      return [seed, ...candidates].map((each) => each.comparableCost);
    };

    expect(costs(1)).toEqual([0, -1, 1]);
    expect(costs(search.split.searchedRuns.length)).toEqual([null, 1, 3]);
  });
});

describe('scoresOf, gains', () => {
  it('reads no searched gain until the candidate’s searched replay finished', () => {
    const search = searchWith();
    const seed = replayedAs(
      replayFor(SET, 'replay_seed', 'candidate_live', null, true),
      () => 'completed',
    );
    const terse = replayedAs(
      replayFor(
        SET,
        'replay_terse',
        'candidate_terse',
        search.split.searchedRuns,
      ),
      () => 'completed',
    );
    const wordy = replayFor(
      SET,
      'replay_wordy',
      'candidate_wordy',
      search.split.searchedRuns,
    );

    const scores = scoresOf(
      search,
      [seed.outcome(), terse.outcome(), wordy.outcome()],
      0.05,
    );
    const [terseScores, wordyScores] = scores.candidates;

    expect(terseScores.searchedGain).not.toBeNull();
    expect(terseScores.searchedSignificance).toBe(
      terseScores.searchedGain?.significance,
    );
    expect(wordyScores.searchedGain).toBeNull();
    expect(wordyScores.searchedSignificance).toBeNull();
    expect(scores.seed.searchedGain).toBeNull();
  });
});

describe('scoresOf, regressions', () => {
  it('counts the searched tasks where a finished candidate did worse than the seed, and none for the seed, an unfinished candidate or a held-out replay not yet run', () => {
    const search = searchWith();
    const [first, second] = search.split.searchedRuns;
    const seed = replayedAs(
      replayFor(SET, 'replay_seed', 'candidate_live', null, true, 3),
      (original) => (original === first.value ? 'failed' : 'completed'),
    );
    const terse = replayedAs(
      replayFor(
        SET,
        'replay_terse',
        'candidate_terse',
        search.split.searchedRuns,
      ),
      (original) =>
        original === first.value || original === second.value
          ? 'failed'
          : 'completed',
    );
    const wordy = replayFor(
      SET,
      'replay_wordy',
      'candidate_wordy',
      search.split.searchedRuns,
    );

    const scores = scoresOf(
      search,
      [seed.outcome(), terse.outcome(), wordy.outcome()],
      0.05,
    );
    const [terseScores, wordyScores] = scores.candidates;

    expect(terseScores.regressions).toEqual({
      searched: 1,
      heldOut: null,
      total: 1,
    });
    expect(wordyScores.regressions).toEqual({
      searched: null,
      heldOut: null,
      total: null,
    });
    expect(scores.seed.regressions).toEqual({
      searched: null,
      heldOut: null,
      total: null,
    });
  });

  it('compares a candidate with a seed stopped at its ceiling on the runs it reached, rather than reading no regressions at all', () => {
    const search = searchWith();
    const [first, second] = search.split.searchedRuns;
    const started = replayFor(
      SET,
      'replay_seed',
      'candidate_live',
      null,
      true,
      3,
    );
    const reserved = started.reserving(
      slots(SET.runs.length),
      runIds(),
      new Date(),
    );
    const seed = reserved.entries
      .flatMap((each) => (each.run ? [each] : []))
      .reduce((built, entry) => {
        const run = present(entry.run);

        return built
          .confirm(run, FINGERPRINT, NOW)
          .recordRunEnd(
            run,
            endOf(entry.original.equals(first) ? 'failed' : 'completed'),
          )
          .recordReview(run, PASSED, null, later(1))
          .measure(run, measuresOf(20, 60_000, 10), later(2))
          .recordVerdict(run, REFERENCE_MET, later(3));
      }, reserved)
      .ceilingReachedAt(later(4));
    const terse = replayedAs(
      replayFor(
        SET,
        'replay_terse',
        'candidate_terse',
        search.split.searchedRuns,
      ),
      (original) =>
        original === first.value || original === second.value
          ? 'failed'
          : 'completed',
    );

    expect(seed.current).toBe('ceiling-reached');

    const [terseScores] = scoresOf(
      search,
      [seed.outcome(), terse.outcome()],
      0.05,
    ).candidates;

    expect(terseScores.regressions.searched).not.toBeNull();
  });

  it('counts no searched regressions while the seed’s replay is still running', () => {
    const search = searchWith();
    const seed = replayFor(SET, 'replay_seed', 'candidate_live', null, true);
    const terse = replayedAs(
      replayFor(
        SET,
        'replay_terse',
        'candidate_terse',
        search.split.searchedRuns,
      ),
      () => 'failed',
    );

    const [terseScores] = scoresOf(
      search,
      [seed.outcome(), terse.outcome()],
      0.05,
    ).candidates;

    expect(terseScores.finished).toBe(true);
    expect(terseScores.regressions).toEqual({
      searched: null,
      heldOut: null,
      total: null,
    });
  });
});

describe('scoresOf, for a fix that only removes parts its pattern proved unused (R11-P2-70)', () => {
  const UNUSED_AIM = PatternAim.of({
    code: '{"mode":"unused-skill"}',
    shows:
      'Implementation had the skill deploy-runbook on 60 runs in a row, and none of them read it',
    gate: 'no',
    tasks: [],
    runs: [],
    proof: 'canary',
    unused: [{ part: 'skill', name: 'deploy-runbook' }],
  });

  const removed = (name: string): StationChange => ({
    part: 'skill',
    name,
    kind: 'removed',
    was: null,
    now: null,
  });

  const PROMPT_CHANGED: StationChange = {
    part: 'prompt',
    name: null,
    kind: 'changed',
    was: 'Build it.',
    now: 'Build it well.',
  };

  // Every run succeeds on both sides, each with the tool errors given.
  const measuredAs = (replay: Replay, errors: number): Replay => {
    const reserved = replay.reserving(
      slots(replay.entries.length),
      runIds(),
      NOW,
    );
    const base = measuresOf(1);

    return reserved.entries.reduce((built, entry) => {
      const run = present(entry.run);

      return built
        .confirm(run, FINGERPRINT, NOW)
        .recordRunEnd(run, endOf('completed'))
        .recordReview(run, PASSED, null, later(60_000))
        .measure(
          run,
          EntryMeasures.of({
            ms: base.ms,
            steps: base.steps,
            errors,
            changedLines: base.changedLines,
            harnessCost: base.harnessCost,
            metered: base.metered,
            runSpent: base.runSpent,
            tokens: base.tokens,
          }),
          later(61_000),
        )
        .recordVerdict(run, REFERENCE_MET, later(62_000));
    }, reserved);
  };

  // As search 34d3f4de: the candidate shows far fewer tool errors than the live config, and succeeds no more often.
  const scoredWith = (changes?: readonly StationChange[]) => {
    const search = searchWith();
    const scored: ScoredSearch = {
      objective: 'pattern',
      aim: UNUSED_AIM,
      budget: search.budget,
      seed: search.seed,
      proposals: search.proposals,
      heldOut: search.heldOut,
      split: search.split,
    };
    const seed = measuredAs(
      replayFor(SET, 'replay_seed', 'candidate_live', null, true),
      4,
    );
    const terse = measuredAs(
      replayFor(
        SET,
        'replay_terse',
        'candidate_terse',
        search.split.searchedRuns,
      ),
      2,
    );

    const replays = [seed.outcome(), terse.outcome()];

    return changes === undefined
      ? scoresOf(scored, replays, 0.05)
      : scoresOf(scored, replays, 0.05, (id) =>
          id.value === 'candidate_terse' ? changes : null,
        );
  };

  it('does not leave to a person a removal of the unused skill whose replays show fewer tool errors: it goes on', () => {
    const scores = scoredWith([removed('deploy-runbook')]);
    const [terse] = scores.candidates;

    expect(terse.observability).toMatchObject({
      outcomeUnchanged: true,
      flagged: false,
    });
    expect(terse.observability?.changes).toContainEqual(
      expect.objectContaining({ measure: 'tool-errors', cut: true }),
    );
    expect(leftToAPerson([], terse.observability)).toBe(false);
    expect(canaryPickOf(scores, null, NO_CONSTRAINTS)).toEqual({
      outcome: 'picked',
      candidateId: CandidateId.of('candidate_terse'),
    });
  });

  it('still leaves to a person the same drop on a candidate that also changes something else, or removes a skill not proved unused', () => {
    for (const changes of [
      [removed('deploy-runbook'), PROMPT_CHANGED],
      [PROMPT_CHANGED],
      [removed('tests')],
      [],
    ]) {
      const scores = scoredWith(changes);

      expect(scores.candidates[0].observability?.flagged).toBe(true);
      expect(canaryPickOf(scores, null, NO_CONSTRAINTS)).toEqual({
        outcome: 'declined',
        reason: 'needs-a-person',
        leftToAPerson: CandidateId.of('candidate_terse'),
      });
    }
  });

  it('gives every check to a candidate whose changes are not known', () => {
    expect(scoredWith().candidates[0].observability?.flagged).toBe(true);
  });

  it('reads each candidate’s own changes, and none for a candidate it does not hold', () => {
    const changesOf = changesAmong([
      {
        id: CandidateId.of('candidate_terse'),
        changedFrom: { changes: [removed('deploy-runbook')] },
      },
      {
        id: CandidateId.of('candidate_wordy'),
        changedFrom: { changes: [PROMPT_CHANGED] },
      },
    ]);

    expect(changesOf(CandidateId.of('candidate_terse'))).toEqual([
      removed('deploy-runbook'),
    ]);
    expect(changesOf(CandidateId.of('candidate_wordy'))).toEqual([
      PROMPT_CHANGED,
    ]);
    expect(changesOf(CandidateId.of('candidate_gone'))).toBeNull();
  });
});
