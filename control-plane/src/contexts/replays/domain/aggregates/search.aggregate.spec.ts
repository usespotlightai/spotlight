import { Search } from '@replays/domain/aggregates/search.aggregate';
import { SearchCandidatePicked } from '@replays/domain/events/search-candidate-picked.event';
import { SearchEnded } from '@replays/domain/events/search-ended.event';
import { SearchHoldingOutRequested } from '@replays/domain/events/search-holding-out-requested.event';
import { SearchIterationRequested } from '@replays/domain/events/search-iteration-requested.event';
import { SearchPickDeclined } from '@replays/domain/events/search-pick-declined.event';
import { SearchReplaysPlanned } from '@replays/domain/events/search-replays-planned.event';
import { SearchStarted } from '@replays/domain/events/search-started.event';
import { SearchStopRequested } from '@replays/domain/events/search-stop-requested.event';
import { InvalidFailureCauseError } from '@replays/domain/exceptions/invalid-failure-cause.error';
import { InvalidSearchError } from '@replays/domain/exceptions/invalid-search.error';
import { LiveConfigChangedError } from '@replays/domain/exceptions/live-config-changed.error';
import { NoLeftCandidateError } from '@replays/domain/exceptions/no-left-candidate.error';
import { ReplaySetStationGoneError } from '@replays/domain/exceptions/replay-set-station-gone.error';
import { SearchCandidateNameTakenError } from '@replays/domain/exceptions/search-candidate-name-taken.error';
import { SearchEndedError } from '@replays/domain/exceptions/search-ended.error';
import { SearchIterationClosedError } from '@replays/domain/exceptions/search-iteration-closed.error';
import { SearchNotReflectingError } from '@replays/domain/exceptions/search-not-reflecting.error';
import { SearchProposalsExhaustedError } from '@replays/domain/exceptions/search-proposals-exhausted.error';
import { SearchReflectingError } from '@replays/domain/exceptions/search-reflecting.error';
import { SearchTakesNoRequestsError } from '@replays/domain/exceptions/search-takes-no-requests.error';
import { UnknownSearchTaskError } from '@replays/domain/exceptions/unknown-search-task.error';
import {
  aBudget,
  AGENT,
  aSearch,
  aSet,
  BY,
  candidateOf,
  later,
  NOW,
  replayedAs,
  replayFor,
  SEARCH_ID,
  searchRunIds,
  sha256,
} from '@replays/domain/replays.fake-spec';
import {
  catastropheBoundOf,
  controlSizingOf,
} from '@replays/domain/services/catastrophe-bound';
import { MIN_PAIRED_TASKS } from '@replays/domain/services/gain-estimate';
import { gatedTasksOf } from '@replays/domain/services/pattern-gate';
import { regressionsOf } from '@replays/domain/services/search-regressions';
import { scoresOf } from '@replays/domain/services/search-scores';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { HeldOutSplit } from '@replays/domain/value-objects/held-out-split.vo';
import { Hypothesis } from '@replays/domain/value-objects/hypothesis.vo';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import { ReflectedTask } from '@replays/domain/value-objects/reflected-task.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { ReplayEndState } from '@replays/domain/value-objects/replay-state';
import { SearchAsk } from '@replays/domain/value-objects/search-ask.vo';
import { SearchBudget } from '@replays/domain/value-objects/search-budget.vo';
import { ATTEMPTS_PER_PROPOSAL } from '@replays/domain/value-objects/search-iteration.vo';
import type { SearchObjective } from '@replays/domain/value-objects/search-objective';
import { SearchRequest } from '@replays/domain/value-objects/search-request.vo';
import {
  isWithoutAVerdict,
  SEARCH_STOP_REASONS,
  type SearchStopReason,
} from '@replays/domain/value-objects/search-stop-reason';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { instanceOf } from '@shared-kernel/domain/instance-of.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { ConfigurationChange } from '@shared-kernel/domain/value-objects/configuration-change.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { describe, expect, it } from 'vitest';

const SEED = ReplayId.of('replay_seed');

const usd = (amount: number) => Money.of(amount, 'USD');

const charged = (amount: number, unpriced = 0) => ({
  spent: usd(amount),
  unpriced,
});

const NO_SPEND = ModelSpent.of([], 0);

const run = (number: number) => RunId.of(`search_run_${number}`);

const searching = (search = aSearch(), runIds = searchRunIds()): Search => {
  const seeded = search.recordReplayEndState(
    SEED,
    'finished',
    charged(5),
    NOW,
    runIds,
    true,
  );

  seeded.pullEvents();

  return seeded;
};

const proposal = (name: string, replay = `replay_${name}`) => ({
  candidateId: CandidateId.of(`candidate_${name}`),
  name: CandidateName.searched(name),
  replayId: ReplayId.of(replay),
});

const proposing = (
  search: Search,
  number: number,
  names: readonly string[],
): Search =>
  names.reduce(
    (built, name) => built.acceptProposal(run(number), proposal(name), null),
    search,
  );

const stageStopped = ({ stage }: Search) =>
  stage.kind === 'stopped' ? stage : null;

const endingReplays = (
  search: Search,
  names: readonly string[],
  end: ReplayEndState,
  runIds: () => RunId,
  spent = 1,
  improved = true,
): Search =>
  names.reduce(
    (built, name) =>
      built.recordReplayEndState(
        ReplayId.of(`replay_${name}`),
        end,
        charged(spent),
        later(1),
        runIds,
        improved,
      ),
    search,
  );

const iterated = (
  search: Search,
  number: number,
  names: readonly string[],
  runIds: () => RunId,
  end: ReplayEndState = 'finished',
): Search =>
  endingReplays(
    proposing(search, number, names)
      .recordRunEnd(
        run(number),
        { failed: false, started: true },
        later(1),
        runIds,
      )
      .recordAgentSpend(run(number), NO_SPEND, later(1), runIds),
    names,
    end,
    runIds,
  );

const stalled = (
  budget = aBudget({ iterations: 4 }),
  runIds = searchRunIds(),
): Search =>
  [1, 2].reduce(
    (built, number) =>
      built
        .recordRunEnd(
          run(number),
          { failed: number === 1, started: true },
          later(number),
          runIds,
        )
        .recordAgentSpend(run(number), NO_SPEND, later(number), runIds),
    searching(aSearch({ budget }), runIds),
  );

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

describe('Search', () => {
  describe('starting', () => {
    it('seeds itself from the live config, saying who started it, with what budget', () => {
      const set = aSet(10);
      const split = HeldOutSplit.drawn({
        searchId: SEARCH_ID,
        entries: set.entries,
        hash: sha256,
      });
      const started = Search.start({
        id: SEARCH_ID,
        calibrates: false,
        set: set.snapshot,
        agent: AGENT,
        budget: aBudget(),
        objective: 'success',
        split,
        seed: { candidate: candidateOf('live').asSeed, replayId: SEED },
        trigger: 'schedule',
        requests: [],
        at: NOW,
        by: BY,
      });

      expect(started.current).toBe('seeding');
      expect(started.isActive).toBe(true);
      expect(started.seed.replay.replayId).toEqual(SEED);
      expect(started.iterations).toEqual([]);

      const events = started.pullEvents();
      const detail = present(
        instanceOf(SearchStarted, events[0]).change.detail,
      );

      expect(events).toEqual([
        new SearchStarted(
          SEARCH_ID,
          set.teamId,
          ConfigurationChange.created(
            {
              resource: 'replay-search',
              id: SEARCH_ID.value,
              key: SEARCH_ID.value,
            },
            BY,
            detail,
          ),
        ),
        new SearchReplaysPlanned(
          SEARCH_ID,
          set.workspaceId,
          [SEED],
          set.station.lineId,
        ),
      ]);
    });

    it('records the agent, budget and how many tasks it holds out', () => {
      const set = aSet(10);
      const started = Search.start({
        id: SEARCH_ID,
        calibrates: false,
        set: set.snapshot,
        agent: AGENT,
        budget: aBudget({ iterations: 4, perIteration: 3, concurrency: 6 }),
        objective: 'success',
        split: HeldOutSplit.drawn({
          searchId: SEARCH_ID,
          entries: set.entries,
          hash: sha256,
        }),
        seed: { candidate: candidateOf('live').asSeed, replayId: SEED },
        trigger: 'schedule',
        requests: [],
        at: NOW,
        by: BY,
      });
      const event = instanceOf(SearchStarted, started.pullEvents()[0]);

      expect(event.change.recordedDetail).toEqual({
        set: 'set_1',
        station: 'station_build',
        harness: 'claude-code',
        model: 'opus',
        effort: 'high',
        iterations: 4,
        perIteration: 3,
        concurrency: 6,
        ceiling: '100 USD',
        heldOutTasks: 3,
        repeats: 1,
        objective: 'success',
        keep: [],
      });
    });

    it('splits exactly the runs of its set', () => {
      const set = aSet(10);

      expect(() =>
        Search.start({
          id: SEARCH_ID,
          calibrates: false,
          set: set.snapshot,
          agent: AGENT,
          budget: aBudget(),
          objective: 'success',
          split: HeldOutSplit.drawn({
            searchId: SEARCH_ID,
            entries: aSet(9).entries,
            hash: sha256,
          }),
          seed: { candidate: candidateOf('live').asSeed, replayId: SEED },
          trigger: 'schedule',
          requests: [],
          at: NOW,
          by: BY,
        }),
      ).toThrow(InvalidSearchError);
    });

    it('starts only from the live config', () => {
      const set = aSet(10);

      expect(() =>
        Search.start({
          id: SEARCH_ID,
          calibrates: false,
          set: set.snapshot,
          agent: AGENT,
          budget: aBudget(),
          objective: 'success',
          split: HeldOutSplit.drawn({
            searchId: SEARCH_ID,
            entries: set.entries,
            hash: sha256,
          }),
          seed: { candidate: candidateOf('searched').asSeed, replayId: SEED },
          trigger: 'schedule',
          requests: [],
          at: NOW,
          by: BY,
        }),
      ).toThrow(InvalidSearchError);
    });

    it('starts nothing on a set whose station is gone', () => {
      expect(() => aSearch({ set: aSet(10).stationLeft(NOW) })).toThrow(
        ReplaySetStationGoneError,
      );
    });

    it('rejects a budget too thin to give each replay a cent', () => {
      expect(() =>
        aSearch({
          budget: aBudget({ iterations: 10, perIteration: 5, ceiling: 0.2 }),
          objective: 'success',
        }),
      ).toThrow(InvalidSearchError);
    });
  });

  describe('seeding', () => {
    describe('a seed that calibrates the station (R11-P3-15)', () => {
      const calibrating = () =>
        aSearch({
          count: 28,
          calibrates: true,
          budget: SearchBudget.automatic({
            ceiling: Money.ceiling(29, 'USD'),
            iterations: 1,
            repeats: null,
          }),
        });
      // Ten tasks replayed twice, and four runs in flight as spend meets the ceiling.
      const pricedAt = (amount: number) => ({ p90: usd(amount), runs: 6 });
      const runsFor = (tasks: number) => 2 * tasks + 4;

      it('sizes its ceiling to its calibration at the price of its own runs, past its share', () => {
        const search = calibrating();
        const share = search.ceilingSplit.seedReplay;
        const perRun = (share.amount + 1) / runsFor(10);
        const sized = search.seedSizedFor(pricedAt(perRun), 10);

        expect(sized.seedCeiling).toEqual(
          usd(perRun).scaledUp(runsFor(10), 1).roundedUpToCent(),
        );
        expect(sized.plannedReplay(SEED, null)?.ceiling).toEqual(
          sized.seedCeiling,
        );
      });

      it('takes no more than its share and the answer’s, and leaves the answer only what it did not take', () => {
        const search = calibrating();
        const { seedReplay, oracle, seedCalibration } = search.ceilingSplit;
        const whole = search.seedSizedFor(pricedAt(5), 16);
        const part = search.seedSizedFor(
          pricedAt((seedReplay.amount + oracle.amount / 2) / runsFor(10)),
          10,
        );

        expect(seedCalibration).toEqual(seedReplay.plus(oracle));
        expect(search.oracleShare).toEqual(oracle);
        expect(whole.seedCeiling).toEqual(seedCalibration);
        expect(whole.oracleShare.amount).toBe(0);
        expect(
          part.seedCeiling.plus(part.oracleShare).equals(seedCalibration),
        ).toBe(true);
      });

      it('counts the tasks it replays before the calibration’s', () => {
        const search = calibrating();
        const share = search.ceilingSplit.seedReplay;
        const perRun = (share.amount - 0.5) / runsFor(10);

        expect(search.seedSizedFor(pricedAt(perRun), 10)).toBe(search);
        expect(
          search.seedSizedFor(pricedAt(perRun), 13).seedCeiling.amount,
        ).toBeGreaterThan(share.amount);
      });

      it('keeps its share until it priced as many runs as go out at once, or priced them in another currency', () => {
        const search = calibrating();

        expect(search.seedSizedFor({ p90: usd(5), runs: 3 }, 10)).toBe(search);
        expect(
          search.seedSizedFor({ p90: Money.of(5, 'EUR'), runs: 6 }, 10),
        ).toBe(search);
      });

      it('sizes it only up', () => {
        const raised = calibrating().seedSizedFor(pricedAt(0.6), 13);

        expect(raised.seedSizedFor(pricedAt(0.6), 13)).toBe(raised);
        expect(raised.seedSizedFor(pricedAt(0.5), 13)).toBe(raised);
      });

      it('leaves the seed of a search that does not calibrate, and one that ended, as they are', () => {
        const plain = aSearch({ count: 28 });
        const ended = searching(calibrating());

        expect(plain.seedSizedFor(pricedAt(5), 10)).toBe(plain);
        expect(ended.seedSizedFor(pricedAt(5), 10)).toBe(ended);
      });
    });

    it('replays the seed of a calibrating search at least twice a run, though the search repeats each run once', () => {
      expect(
        aSearch({ calibrates: true }).plannedReplay(SEED, null),
      ).toMatchObject({ calibration: true, repeats: 3, runSubset: null });
    });

    it('replays the searched tasks a comparison needs, then the held-out ones, then the other searched ones, though it holds out the oldest (DOP-48, R10-37)', () => {
      const set = aSet(10);
      const tasks = set.entries.map((each) => each.taskId);
      const search = Search.start({
        id: SEARCH_ID,
        calibrates: true,
        set: set.snapshot,
        agent: AGENT,
        budget: aBudget(),
        objective: 'success',
        split: HeldOutSplit.drawn({
          searchId: SEARCH_ID,
          entries: set.entries,
          hash: sha256,
          searchedBefore: tasks.slice(3),
        }),
        seed: { candidate: candidateOf('live').asSeed, replayId: SEED },
        trigger: 'schedule',
        requests: [],
        at: NOW,
        by: BY,
      });

      expect(search.split.heldOut.map((each) => each.taskId)).toEqual(
        tasks.slice(0, 3),
      );
      expect(search.replayOrder).toEqual([
        ...tasks.slice(3, 8),
        ...tasks.slice(0, 3),
        ...tasks.slice(8),
      ]);
    });

    it('is calibrating while the seed of a search that calibrates replays, and not after (R10-10)', () => {
      const search = aSearch({ calibrates: true });

      expect(search.isCalibrating).toBe(true);
      expect(aSearch().isCalibrating).toBe(false);
      expect(searching(search).isCalibrating).toBe(false);
    });

    it('wants its first iteration once its seed replay finished', () => {
      const runIds = searchRunIds();
      const seeded = aSearch().recordReplayEndState(
        SEED,
        'finished',
        charged(5),
        NOW,
        runIds,
        true,
      );

      expect(seeded.current).toBe('searching');
      expect(seeded.activeRun).toEqual(run(1));
      expect(seeded.iterations.map((each) => each.current)).toEqual(['wanted']);
      expect(seeded.spent.amount).toBe(5);
      expect(seeded.pullEvents()).toEqual([
        new SearchIterationRequested(SEARCH_ID, seeded.workspaceId, 1, run(1)),
      ]);
    });

    it('lets a seed that costs more than its share finish, and replays a waiting requested candidate after it', () => {
      const runIds = searchRunIds();
      const search = aSearch({
        count: 8,
        calibrates: true,
        budget: SearchBudget.automatic({
          ceiling: Money.ceiling(10, 'USD'),
          iterations: null,
          repeats: null,
        }),
      }).request(
        SearchRequest.of({
          candidateId: CandidateId.of('candidate_asked'),
          name: CandidateName.searched('asked'),
          requestedBy: UserId.of('user_asking'),
        }),
      );
      const needed = usd(8 * 3 * 0.079);
      const ceiling = search.plannedReplay(SEED, null)?.ceiling ?? usd(0);

      expect(needed.isWithin(search.ceilingSplit.seed)).toBe(false);
      expect(needed.isWithin(ceiling)).toBe(true);

      const seeded = search.recordReplayEndState(
        SEED,
        'finished',
        { spent: ceiling, unpriced: 0 },
        NOW,
        runIds,
        true,
      );

      expect(seeded.current).toBe('searching');
      expect(seeded.wantedIteration?.kind).toBe('request');
    });

    it('ends, its ceiling reached, when its seed replay reached its ceiling with nothing left for an iteration, or ran nothing', () => {
      const over = aSearch().recordReplayEndState(
        SEED,
        'ceiling-reached',
        charged(95),
        NOW,
        searchRunIds(),
        true,
      );
      const empty = aSearch().recordReplayEndState(
        SEED,
        'ceiling-reached',
        charged(5),
        NOW,
        searchRunIds(),
        true,
        true,
      );

      expect(over.current).toBe('finished');
      expect(over.stopReason).toBe('ceiling-reached');
      expect(over.iterations).toEqual([]);
      expect(empty.stopReason).toBe('ceiling-reached');
    });

    it('runs its agent on what is left once its seed stopped at its share, and replays candidates only on the runs the seed reached', () => {
      const runIds = searchRunIds();
      const capped = aSearch().recordReplayEndState(
        SEED,
        'ceiling-reached',
        charged(20),
        NOW,
        runIds,
        true,
      );

      expect(capped.current).toBe('searching');
      expect(capped.wantedIteration?.kind).toBe('propose');

      const proposed = proposing(capped, 1, ['one']);
      const reached = proposed.split.searchedRuns.slice(0, 2);

      expect(
        present(proposed.plannedReplay(ReplayId.of('replay_one'), reached))
          .runSubset,
      ).toEqual(reached);
    });

    it('ends with a plain reason, instead of spending its ceiling, when its seed replay finished with no entry judged', () => {
      const unjudged = aSearch().recordReplayEndState(
        SEED,
        'finished',
        charged(5),
        NOW,
        searchRunIds(),
        false,
        true,
      );

      expect(unjudged.current).toBe('stopped');
      expect(unjudged.stopReason).toBe('seed-unjudged');
      expect(unjudged.iterations).toEqual([]);
      expect(unjudged.endedAt).toEqual(NOW);
    });

    const SENT_BACK_SHORT = {
      kind: 'sent-back',
      read: 3,
      needed: 5,
      set: null,
    } as const;

    it.each(['finished', 'ceiling-reached'] as const)(
      'ends without proposing when its seed replay %s shows replay does not track live, keeping what its reading lacked (R10-23)',
      (end) => {
        const uncalibrated = aSearch().recordReplayEndState(
          SEED,
          end,
          charged(5),
          NOW,
          searchRunIds(),
          false,
          false,
          SENT_BACK_SHORT,
        );

        expect(uncalibrated.current).toBe('stopped');
        expect(uncalibrated.stopReason).toBe('replay-uncalibrated');
        // Only a seed stopped at its ceiling says so, so the text blames the ceiling only then (R11-P2-89).
        expect(uncalibrated.calibrationLack).toEqual(
          end === 'ceiling-reached'
            ? { ...SENT_BACK_SHORT, ceilingReached: true }
            : SENT_BACK_SHORT,
        );
        expect(uncalibrated.iterations).toEqual([]);
      },
    );

    it.each(['stopped', 'deleted'] as const)(
      'ends, its seed failed, when its seed replay ended %s',
      (end) => {
        const failed = aSearch().recordReplayEndState(
          SEED,
          end,
          charged(5),
          NOW,
          searchRunIds(),
          true,
        );

        expect(failed.current).toBe('stopped');
        expect(failed.stopReason).toBe('seed-failed');
        expect(failed.endedAt).toEqual(NOW);
        expect(failed.pullEvents()).toEqual([
          new SearchEnded(
            SEARCH_ID,
            failed.workspaceId,
            'stopped',
            'seed-failed',
            null,
            [],
          ),
        ]);
      },
    );

    it('takes no candidates while seeding', () => {
      expect(() =>
        aSearch().acceptProposal(run(1), proposal('terse'), null),
      ).toThrow(SearchIterationClosedError);
    });
  });

  describe('proposing', () => {
    it('accepts a candidate from its active run', () => {
      const accepted = searching().acceptProposal(
        run(1),
        proposal('terse'),
        null,
      );

      expect(accepted.proposals.map((each) => each.name.value)).toEqual([
        'terse',
      ]);
      expect(accepted.pullEvents()).toEqual([
        new SearchReplaysPlanned(
          SEARCH_ID,
          accepted.workspaceId,
          [ReplayId.of('replay_terse')],
          accepted.station.lineId,
        ),
      ]);
    });

    it('takes at most its per-iteration number of candidates from one run', () => {
      const full = proposing(searching(), 1, ['one', 'two']);

      expect(() =>
        full.acceptProposal(run(1), proposal('three'), null),
      ).toThrow(SearchProposalsExhaustedError);
    });

    it(`stops taking proposals from a run that tried ${ATTEMPTS_PER_PROPOSAL} times its number`, () => {
      let search = searching();

      for (let tried = 0; tried < 2 * ATTEMPTS_PER_PROPOSAL; tried += 1) {
        search = search.proposalRejected(run(1));
      }

      expect(search.iterations[0]?.attempts).toBe(6);
      expect(() =>
        search.acceptProposal(run(1), proposal('late'), null),
      ).toThrow(SearchProposalsExhaustedError);
      expect(() => search.proposalRejected(run(1))).toThrow(
        SearchProposalsExhaustedError,
      );
    });

    it('keeps why the station’s file took no proposal, of the last one refused for it', () => {
      const search = searching()
        .proposalRejected(run(1), 'It holds a comment.')
        .proposalRejected(run(1), `It is one line.${' '.repeat(2_000)}`)
        .proposalRejected(run(1));

      expect(search.iterations[0]?.attempts).toBe(3);
      expect(search.iterations[0]?.unwritable).toMatch(/^It is one line\./);
      expect(search.iterations[0]?.unwritable?.length).toBeLessThanOrEqual(
        1_000,
      );
    });

    it('knows whether a person asked for it, also when they join a search that Spotlight started', () => {
      const askOf = (requestedBy: string | null, from = 1) =>
        SearchAsk.of({
          id: CandidateId.of(`ask_${requestedBy ?? 'spotlight'}`),
          name: CandidateName.searched(requestedBy === null ? 'own' : 'theirs'),
          hypothesis: Hypothesis.of('The agents skip the tests.'),
          requestedBy: requestedBy === null ? null : UserId.of(requestedBy),
          from,
        });
      const own = aSearch({ asks: [askOf(null)] });

      expect(aSearch().somebodyAskedForIt).toBe(false);
      expect(own.somebodyAskedForIt).toBe(false);
      expect(own.ask(askOf('user_1')).somebodyAskedForIt).toBe(true);
      expect(aSearch().ask(askOf('user_1')).somebodyAskedForIt).toBe(true);
      expect(aSearch({ asks: [askOf('user_1')] }).somebodyAskedForIt).toBe(
        true,
      );
      expect(aSearch({ requestedBy: 'user_1' }).somebodyAskedForIt).toBe(true);
    });

    it('takes no candidate once its run ended, nor from a run that was never its run', () => {
      const ended = searching()
        .recordRunEnd(
          run(1),
          { failed: false, started: true },
          later(1),
          searchRunIds(),
        )
        .recordAgentSpend(run(1), NO_SPEND, later(1), searchRunIds());

      expect(() =>
        ended.acceptProposal(run(1), proposal('late'), null),
      ).toThrow(SearchIterationClosedError);
      expect(() =>
        searching().acceptProposal(run(9), proposal('other'), null),
      ).toThrow(SearchIterationClosedError);
    });

    it('rejects a name it used already, in any iteration', () => {
      const runIds = searchRunIds();
      const first = iterated(
        searching(aSearch(), runIds),
        1,
        ['terse'],
        runIds,
      );

      expect(first.activeRun).toEqual(run(2));
      expect(() =>
        first.acceptProposal(run(2), proposal('terse', 'replay_x'), null),
      ).toThrow(SearchCandidateNameTakenError);
    });
  });

  describe('iterating', () => {
    it('closes an iteration only once its run and every replay it proposed ended, then wants the next', () => {
      const runIds = searchRunIds();
      const proposed = proposing(searching(aSearch(), runIds), 1, [
        'one',
        'two',
      ]);
      const runOver = proposed
        .recordRunEnd(
          run(1),
          { failed: false, started: true },
          later(1),
          runIds,
        )
        .recordAgentSpend(run(1), NO_SPEND, later(1), runIds);

      expect(runOver.iterations).toHaveLength(1);

      const oneLeft = endingReplays(runOver, ['one'], 'finished', runIds);

      expect(oneLeft.iterations).toHaveLength(1);

      const next = endingReplays(oneLeft, ['two'], 'ceiling-reached', runIds);

      expect(next.iterations.map((each) => each.current)).toEqual([
        'ended',
        'wanted',
      ]);
      expect(next.pullEvents().slice(-1)[0]).toEqual(
        new SearchIterationRequested(SEARCH_ID, next.workspaceId, 2, run(2)),
      );
    });

    it('takes word of a replay’s end once', () => {
      const runIds = searchRunIds();
      const seeded = searching(aSearch(), runIds);
      const proposed = proposing(seeded, 1, ['one']);
      const ended = endingReplays(proposed, ['one'], 'finished', runIds);

      const again = endingReplays(ended, ['one'], 'stopped', runIds, 9);

      expect(again.proposals[0]?.replay.end).toBe('finished');
      expect(again.proposals[0]?.replay.spent?.amount).toBe(9);
      expect(again.iterations).toHaveLength(ended.iterations.length);
      expect(endingReplays(ended, ['one'], 'stopped', runIds, 0.5)).toBe(ended);
      expect(
        seeded.recordReplayEndState(
          SEED,
          'stopped',
          charged(1),
          NOW,
          runIds,
          true,
        ),
      ).toBe(seeded);
    });

    it('knows a planned replay awaits its start until it is seen started, once', () => {
      const planned = aSearch();
      const started = planned.replayStarted(SEED);

      expect(planned.replaysAwaitingStart).toEqual([SEED]);
      expect(started.replaysAwaitingStart).toEqual([]);
      expect(started.replayStarted(SEED)).toBe(started);
      expect(planned.replayStarted(ReplayId.of('elsewhere'))).toBe(planned);
    });

    it('takes what a replay spent after it ended, only ever more, and adds it to the spend of the next iteration', () => {
      const runIds = searchRunIds();
      const seeded = searching(aSearch(), runIds);
      const grown = seeded.replaySpent(SEED, charged(7));

      expect(grown.seed.replay.spent?.amount).toBe(7);
      expect(grown.spent.amount).toBe(7);
      expect(grown.replaySpent(SEED, charged(6))).toBe(grown);
      expect(
        grown.replaySpent(SEED, { spent: Money.of(9, 'EUR'), unpriced: 0 }),
      ).toBe(grown);
      expect(grown.replaySpent(ReplayId.of('elsewhere'), charged(9))).toBe(
        grown,
      );
      expect(
        aSearch().replaySpent(SEED, charged(3)).seed.replay.spent,
      ).toBeNull();
    });

    it('closes an iteration only once its agent’s spend is known, however late it comes', () => {
      const runIds = searchRunIds();
      const ended = searching(aSearch(), runIds).recordRunEnd(
        run(1),
        { failed: false, started: true },
        later(1),
        runIds,
      );

      expect(ended.activeRun).toBeNull();
      expect(ended.awaitingAgentSpend.map((each) => each.number)).toEqual([1]);

      const spent = ended.recordAgentSpend(
        run(1),
        ModelSpent.of([usd(2)], 0),
        later(2),
        runIds,
      );

      expect(spent.activeRun).toEqual(run(2));
      expect(spent.spent.amount).toBe(7);
      expect(
        spent.recordAgentSpend(
          run(1),
          ModelSpent.of([usd(9)], 0),
          later(3),
          runIds,
        ).spent.amount,
      ).toBe(7);
    });

    it('closes an iteration whose run never started without waiting for a spend', () => {
      const runIds = searchRunIds();
      const cancelled = searching(aSearch(), runIds).recordRunEnd(
        run(1),
        { failed: true, started: false },
        later(1),
        runIds,
      );

      expect(cancelled.activeRun).toEqual(run(2));
      expect(cancelled.iterations[0]?.agentSpent?.unpriced).toBe(0);
    });

    it('charges an unpriced or foreign agent run its whole limit, and searches on while that fits', () => {
      for (const spent of [
        ModelSpent.of([usd(0.1)], 1),
        ModelSpent.of([Money.of(0.1, 'EUR')], 0),
      ]) {
        const runIds = searchRunIds();
        const seeded = searching(
          aSearch({ budget: aBudget({ iterations: 5 }) }),
          runIds,
        );
        const search = endingReplays(
          proposing(seeded, 1, ['one'])
            .recordRunEnd(
              run(1),
              { failed: false, started: true },
              later(1),
              runIds,
            )
            .recordAgentSpend(run(1), spent, later(1), runIds),
          ['one'],
          'finished',
          runIds,
        );

        expect(
          search.spent.equals(usd(6).plus(seeded.ceilingSplit.agentRun)),
        ).toBe(true);
        expect(search.current).toBe('searching');
        expect(search.activeRun).toEqual(run(2));
      }
    });

    it('charges each unpriced or foreign run of a replay its share per run', () => {
      const seeded = aSearch().recordReplayEndState(
        SEED,
        'finished',
        charged(5, 3),
        NOW,
        searchRunIds(),
        true,
      );

      expect(
        seeded.spent.equals(
          usd(5).plus(seeded.ceilingSplit.perRun.scaled(3, 1)),
        ),
      ).toBe(true);
      expect(seeded.replaySpent(SEED, charged(5, 2))).toBe(seeded);
      expect(seeded.replaySpent(SEED, charged(5, 4)).seed.replay.unpriced).toBe(
        4,
      );
    });

    it('takes the replay’s charge as a whole, so a run priced later is charged once and not also as unpriced', () => {
      const seeded = aSearch().recordReplayEndState(
        SEED,
        'finished',
        charged(5, 1),
        NOW,
        searchRunIds(),
        true,
      );
      const priced = seeded.replaySpent(SEED, charged(6, 0));

      expect(priced.seed.replay.spent?.amount).toBe(6);
      expect(priced.seed.replay.unpriced).toBe(0);
      expect(priced.spent.equals(usd(6))).toBe(true);
      expect(priced.replaySpent(SEED, charged(0))).toBe(priced);
    });

    it('takes word that Work queued its run, and what its agent spent', () => {
      const runIds = searchRunIds();
      const search = searching(aSearch(), runIds)
        .queueRun(run(1))
        .recordAgentSpend(
          run(1),
          ModelSpent.of([usd(2), Money.of(1, 'EUR')], 0),
          later(1),
          runIds,
        );

      expect(search.iterations[0]?.current).toBe('running');
      expect(search.spent.amount).toBe(5 + search.ceilingSplit.agentRun.amount);
    });

    it('looks into why it stalled, as an iteration of its own, once two in a row came to nothing and a reflection and one more iteration are left', () => {
      const search = stalled();
      const [, , reflection] = search.iterations;

      expect(search.current).toBe('searching');
      expect(search.iterations.map((each) => each.kind)).toEqual([
        'propose',
        'propose',
        'reflect',
      ]);
      expect(reflection.current).toBe('wanted');
      expect(search.activeRun).toEqual(run(3));
    });

    it('ends stalled without looking into why when only one iteration is left after two came to nothing', () => {
      const search = stalled(aBudget({ iterations: 3 }));

      expect(search.current).toBe('finished');
      expect(search.stopReason).toBe('stalled');
      expect(search.iterations.map((each) => each.kind)).toEqual([
        'propose',
        'propose',
      ]);
    });

    it('counts an iteration whose candidates finished but beat nothing before them as coming to nothing', () => {
      const runIds = searchRunIds();
      const seeded = searching(
        aSearch({ budget: aBudget({ iterations: 5 }) }),
        runIds,
      );
      const flat = (search: Search, number: number, name: string) =>
        endingReplays(
          proposing(search, number, [name])
            .recordRunEnd(
              run(number),
              { failed: false, started: true },
              later(number),
              runIds,
            )
            .recordAgentSpend(run(number), NO_SPEND, later(number), runIds),
          [name],
          'finished',
          runIds,
          1,
          false,
        );
      const twice = flat(flat(seeded, 1, 'one'), 2, 'two');

      expect(twice.iterations.map((each) => each.kind)).toEqual([
        'propose',
        'propose',
        'reflect',
      ]);
      expect(twice.proposals.map((each) => each.improved)).toEqual([
        false,
        false,
      ]);
    });

    it('ends having spent its iterations, without looking into why, when none is left after two came to nothing', () => {
      const search = stalled(aBudget({ iterations: 2 }));

      expect(search.current).toBe('finished');
      expect(search.stopReason).toBe('iterations-spent');
      expect(search.iterations.map((each) => each.kind)).toEqual([
        'propose',
        'propose',
      ]);
    });

    it('does not count an iteration whose run failed as coming to nothing when one of its candidates improved', () => {
      const runIds = searchRunIds();
      const improvedThenFailed = endingReplays(
        proposing(
          searching(aSearch({ budget: aBudget({ iterations: 5 }) }), runIds),
          1,
          ['good'],
        ),
        ['good'],
        'finished',
        runIds,
      )
        .recordRunEnd(run(1), { failed: true, started: true }, later(1), runIds)
        .recordAgentSpend(run(1), NO_SPEND, later(1), runIds);
      const search = improvedThenFailed
        .recordRunEnd(run(2), { failed: true, started: true }, later(2), runIds)
        .recordAgentSpend(run(2), NO_SPEND, later(2), runIds);

      expect(search.iterations[0]?.current).toBe('failed');
      expect(search.iterations[0]?.cameToNothing).toBe(false);
      expect(search.iterations[1]?.cameToNothing).toBe(true);
      expect(search.iterations.map((each) => each.kind)).toEqual([
        'propose',
        'propose',
        'propose',
      ]);
    });

    it('keeps going after one iteration that came to nothing, when the next finds something', () => {
      const runIds = searchRunIds();
      const search = iterated(
        searching(aSearch({ budget: aBudget({ iterations: 5 }) }), runIds)
          .recordRunEnd(
            run(1),
            { failed: true, started: true },
            later(1),
            runIds,
          )
          .recordAgentSpend(run(1), NO_SPEND, later(1), runIds),
        2,
        ['good'],
        runIds,
      )
        .recordRunEnd(
          run(3),
          { failed: false, started: true },
          later(3),
          runIds,
        )
        .recordAgentSpend(run(3), NO_SPEND, later(3), runIds);

      expect(search.current).toBe('searching');
      expect(search.iterations).toHaveLength(4);
    });

    it('holds out its candidates once its iterations are spent', () => {
      const runIds = searchRunIds();
      let search = searching(aSearch(), runIds);

      search = iterated(search, 1, ['one'], runIds);
      search = iterated(search, 2, ['two'], runIds);
      search.pullEvents();
      search = iterated(search, 3, ['three'], runIds);

      expect(search.current).toBe('holding-out');
      expect(search.stopReason).toBe('iterations-spent');
      expect(search.endedAt).toBeNull();
      expect(search.pullEvents()).toEqual([
        new SearchReplaysPlanned(
          SEARCH_ID,
          search.workspaceId,
          [ReplayId.of('replay_three')],
          search.station.lineId,
        ),
        new SearchHoldingOutRequested(SEARCH_ID, search.workspaceId),
      ]);
    });

    it('finishes without holding out when no candidate’s replay finished', () => {
      const runIds = searchRunIds();
      let search = searching(
        aSearch({ budget: aBudget({ iterations: 1 }) }),
        runIds,
      );

      search = iterated(search, 1, ['one'], runIds, 'stopped');

      expect(search.current).toBe('finished');
      expect(search.stopReason).toBe('iterations-spent');
      expect(search.pullEvents().slice(-1)[0]).toEqual(
        new SearchEnded(
          SEARCH_ID,
          search.workspaceId,
          'finished',
          'iterations-spent',
          null,
          [],
        ),
      );
    });

    it('stops searching once another iteration would not fit under its ceiling', () => {
      const runIds = searchRunIds();
      const search = endingReplays(
        proposing(
          searching(
            aSearch({ budget: aBudget({ iterations: 5, ceiling: 20 }) }),
            runIds,
          ),
          1,
          ['costly'],
        )
          .recordRunEnd(
            run(1),
            { failed: false, started: true },
            later(1),
            runIds,
          )
          .recordAgentSpend(run(1), NO_SPEND, later(1), runIds),
        ['costly'],
        'finished',
        runIds,
        14.9,
      );

      expect(search.current).toBe('holding-out');
      expect(search.stopReason).toBe('ceiling-reached');
    });
  });

  describe('reflecting', () => {
    const searchedTask = (search: Search, at = 0) => {
      const entry = search.split.searched.find((_, place) => place === at);

      if (entry === undefined) {
        throw new Error(`no searched task ${at}`);
      }

      return ReflectedTask.of({
        taskId: entry.taskId,
        originalRunId: entry.runId,
        replayRunId: RunId.of(`replayed_${entry.runId.value}`),
      });
    };

    const reflecting = (budget = aBudget({ iterations: 4 })): Search => {
      const search = stalled(budget, runIds);

      return search.reflectingOn(
        run(3),
        search.seed.candidateId,
        [searchedTask(search, 0), searchedTask(search, 1)],
        later(3),
        runIds,
      );
    };

    const causeInput = (search: Search, at: number, cause: string) => ({
      taskId: searchedTask(search, at).taskId,
      cause,
      evidence: `Task ${at} failed because of the ${cause}.`,
      suggestion: cause === 'config' ? null : `Fix the ${cause}.`,
    });

    const reflected = (search: Search): Search =>
      search
        .recordRunEnd(
          run(3),
          { failed: false, started: true },
          later(3),
          runIds,
        )
        .recordAgentSpend(run(3), NO_SPEND, later(3), runIds);

    let runIds = searchRunIds();

    const stalledAgain = (budget = aBudget({ iterations: 4 })): Search => {
      runIds = searchRunIds();
      return reflecting(budget);
    };

    it('looks only into the tasks it searched, once, before its run is queued', () => {
      const search = stalledAgain();
      const heldOut = search.split.heldOut[0];

      const at = (from: Search, tasks: readonly ReflectedTask[], on = run(3)) =>
        from.reflectingOn(on, from.seed.candidateId, tasks, later(3), runIds);

      expect(search.iterations[2]?.reflectedOn).toHaveLength(2);
      expect(search.iterations[2]?.incumbent).toEqual(search.seed.candidateId);
      expect(
        at(search, [searchedTask(search, 2)]).iterations[2]?.reflectedOn,
      ).toHaveLength(2);
      expect(() =>
        at(stalled(), [
          ReflectedTask.of({
            taskId: heldOut.taskId,
            originalRunId: heldOut.runId,
            replayRunId: RunId.of('replayed_held_out'),
          }),
        ]),
      ).toThrow(InvalidSearchError);
      expect(() =>
        stalled().reflectingOn(
          run(3),
          CandidateId.of('candidate_stranger'),
          [searchedTask(search, 0)],
          later(3),
          runIds,
        ),
      ).toThrow(InvalidSearchError);
      expect(() => at(searching(), [searchedTask(search, 0)], run(1))).toThrow(
        InvalidSearchError,
      );
    });

    it('ends stalled without running when the best config so far fails none of the searched tasks', () => {
      runIds = searchRunIds();
      const stalledSearch = stalled(aBudget({ iterations: 4 }), runIds);

      stalledSearch.pullEvents();

      const ended = stalledSearch.reflectingOn(
        run(3),
        stalledSearch.seed.candidateId,
        [],
        later(3),
        runIds,
      );

      expect(ended.stopReason).toBe('stalled');
      expect(ended.activeRun).toBeNull();
      expect(ended.iterations[2]?.result).toBe('no-failures');
      expect(ended.iterations[2]?.endedSearch).toBe(true);
      expect(ended.endingReflection).toBe(ended.iterations[2]);
      expect(ended.pullEvents()).toContainEqual(expect.any(SearchEnded));
    });

    it('records one cause per task it looks into, the later replacing the earlier', () => {
      const search = stalledAgain();
      const recorded = search
        .recordCause(run(3), causeInput(search, 0, 'judge'), later(4))
        .recordCause(run(3), causeInput(search, 0, 'config'), later(5))
        .recordCause(run(3), causeInput(search, 1, 'task'), later(5));
      const causes = recorded.iterations[2]?.causes ?? [];

      expect(causes.map((each) => [each.taskId, each.cause])).toEqual([
        [searchedTask(search, 0).taskId, 'config'],
        [searchedTask(search, 1).taskId, 'task'],
      ]);
      expect(causes[1]).toMatchObject({
        originalRunId: searchedTask(search, 1).originalRunId,
        replayRunId: searchedTask(search, 1).replayRunId,
        evidence: 'Task 1 failed because of the task.',
        suggestion: 'Fix the task.',
      });
    });

    it('rejects a cause for a task it does not look into, held out or not, alike', () => {
      const search = stalledAgain();
      const heldOut = search.split.heldOut[0]?.taskId;

      for (const taskId of [
        heldOut,
        searchedTask(search, 2).taskId,
        TaskId.of('task_unknown'),
      ]) {
        expect(() =>
          search.recordCause(
            run(3),
            { ...causeInput(search, 0, 'config'), taskId },
            later(4),
          ),
        ).toThrow(UnknownSearchTaskError);
      }
    });

    it('rejects a cause it cannot read, from an iteration that proposes, or once its run ended', () => {
      const search = stalledAgain();

      expect(() =>
        search.recordCause(
          run(3),
          { ...causeInput(search, 0, 'config'), cause: 'luck' },
          later(4),
        ),
      ).toThrow(InvalidFailureCauseError);
      expect(() =>
        search.recordCause(
          run(3),
          { ...causeInput(search, 0, 'config'), evidence: '  ' },
          later(4),
        ),
      ).toThrow(InvalidFailureCauseError);
      expect(() =>
        searching().recordCause(
          run(1),
          causeInput(search, 0, 'config'),
          later(4),
        ),
      ).toThrow(SearchNotReflectingError);
      expect(() =>
        search
          .recordRunEnd(
            run(3),
            { failed: false, started: true },
            later(3),
            runIds,
          )
          .recordCause(run(3), causeInput(search, 0, 'config'), later(4)),
      ).toThrow(SearchIterationClosedError);
    });

    it('takes no candidate while it looks into why it stalled', () => {
      expect(() =>
        stalledAgain().acceptProposal(run(3), proposal('late'), null),
      ).toThrow(SearchReflectingError);
    });

    it('searches on, its stall cleared, once it finds a cause the config can fix', () => {
      const search = stalledAgain(aBudget({ iterations: 7 }));
      const reflection = search
        .recordCause(run(3), causeInput(search, 0, 'config'), later(4))
        .recordCause(run(3), causeInput(search, 1, 'judge'), later(4));

      reflection.pullEvents();

      const goneOn = reflected(reflection);

      expect(goneOn.current).toBe('searching');
      expect(goneOn.iterations[3]?.kind).toBe('propose');
      expect(goneOn.iterations[2]?.result).toBe('continued');
      expect(goneOn.iterations[2]?.endedSearch).toBe(false);
      expect(goneOn.pullEvents()).toEqual([
        new SearchIterationRequested(SEARCH_ID, goneOn.workspaceId, 4, run(4)),
      ]);

      const once = goneOn
        .recordRunEnd(run(4), { failed: true, started: true }, later(5), runIds)
        .recordAgentSpend(run(4), NO_SPEND, later(5), runIds);

      expect(once.iterations[4]?.kind).toBe('propose');

      const twice = once
        .recordRunEnd(run(5), { failed: true, started: true }, later(6), runIds)
        .recordAgentSpend(run(5), NO_SPEND, later(6), runIds);

      expect(twice.iterations[5]?.kind).toBe('reflect');
    });

    it('ends stalled, keeping what is left of its budget, when nothing it found is for the config to fix', () => {
      for (const causes of [['task'], ['task', 'judge']]) {
        const search = stalledAgain(aBudget({ iterations: 6 }));
        const reflection = causes.reduce(
          (built, cause, at) =>
            built.recordCause(run(3), causeInput(search, at, cause), later(4)),
          search,
        );

        reflection.pullEvents();

        const ended = reflected(reflection);

        expect(ended.current).toBe('finished');
        expect(ended.stopReason).toBe('stalled');
        expect(ended.iterations).toHaveLength(3);
        expect(ended.iterations[2]?.result).toBe('no-config-cause');
        expect(ended.iterations[2]?.endedSearch).toBe(true);
        expect(ended.pullEvents()).toEqual([expect.any(SearchEnded)]);
      }
    });

    it('replays a waiting requested candidate before it ends stalled', () => {
      const search = stalledAgain(aBudget({ iterations: 6 })).request(
        SearchRequest.of({
          candidateId: CandidateId.of('candidate_asked'),
          name: CandidateName.searched('asked'),
          requestedBy: UserId.of('user_asking'),
        }),
      );
      const reflection = search.recordCause(
        run(3),
        causeInput(search, 0, 'task'),
        later(4),
      );

      const next = reflected(reflection);

      expect(next.current).toBe('searching');
      expect(next.iterations[2]?.result).toBe('no-config-cause');
      expect(next.wantedIteration?.kind).toBe('request');
    });

    it('gives a waiting ask its iteration before it ends stalled', () => {
      const search = stalledAgain(aBudget({ iterations: 6 }));
      const next = reflected(
        search
          .ask(
            SearchAsk.of({
              id: CandidateId.of('ask_changelog'),
              name: CandidateName.searched('changelog'),
              hypothesis: Hypothesis.of('The agents skip the CHANGELOG.'),
              requestedBy: UserId.of('user_asking'),
              from: search.askIteration,
            }),
          )
          .recordCause(run(3), causeInput(search, 0, 'task'), later(4)),
      );

      expect(next.current).toBe('searching');
      expect(next.wantedIteration?.kind).toBe('propose');
      expect(next.endingReflection).toBeNull();
    });

    it('ends stalled when its run failed before it said anything', () => {
      const search = stalledAgain().recordRunEnd(
        run(3),
        { failed: true, started: false },
        later(3),
        runIds,
      );

      expect(search.stopReason).toBe('stalled');
      expect(search.iterations[2]?.result).toBe('did-not-run');
      expect(search.iterations[2]?.endedSearch).toBe(true);
    });

    it('holds out what it found before it stalled', () => {
      runIds = searchRunIds();
      const found = iterated(
        searching(aSearch({ budget: aBudget({ iterations: 6 }) }), runIds),
        1,
        ['good'],
        runIds,
      );
      const twice = [2, 3].reduce(
        (built, number) =>
          built
            .recordRunEnd(
              run(number),
              { failed: true, started: true },
              later(number),
              runIds,
            )
            .recordAgentSpend(run(number), NO_SPEND, later(number), runIds),
        found,
      );
      const ended = twice
        .recordRunEnd(
          run(4),
          { failed: false, started: true },
          later(4),
          runIds,
        )
        .recordAgentSpend(run(4), NO_SPEND, later(4), runIds);

      expect(twice.iterations[3]?.kind).toBe('reflect');
      expect(ended.current).toBe('holding-out');
      expect(ended.stopReason).toBe('stalled');
    });

    it('says it ended the search when it found a config cause but the budget left no room to try it', () => {
      const search = stalledAgain();
      const costly = search
        .recordCause(run(3), causeInput(search, 0, 'config'), later(4))
        .recordRunEnd(
          run(3),
          { failed: false, started: true },
          later(3),
          runIds,
        );
      const broke = costly.recordAgentSpend(
        run(3),
        ModelSpent.of([usd(99)], 0),
        later(4),
        runIds,
      );

      expect(costly.current).toBe('searching');
      expect(broke.stopReason).toBe('ceiling-reached');
      expect(broke.iterations[2]?.result).toBe('ceiling-reached');
      expect(broke.iterations[2]?.endedSearch).toBe(true);
    });
  });

  const holdingOutFinished = (): Search => {
    const SET = aSet(10);
    const runIds = searchRunIds();
    const search = iterated(
      searching(
        aSearch({ budget: aBudget({ iterations: 1, perIteration: 2 }) }),
        runIds,
      ),
      1,
      ['one'],
      runIds,
    );
    let count = 0;

    return search
      .heldOutFrom(
        scoresOf(
          search,
          [
            replayedAs(
              replayFor(SET, 'replay_seed', 'candidate_live', null, true),
              () => 'completed',
              3,
            ).outcome(),
            replayedAs(
              replayFor(
                SET,
                'replay_one',
                'candidate_one',
                search.split.searchedRuns,
              ),
              () => 'completed',
              1,
            ).outcome(),
          ],
          0.05,
        ),
        () => ReplayId.of(`held_out_${++count}`),
        NOW,
      )
      .recordReplayEndState(
        ReplayId.of('held_out_1'),
        'finished',
        charged(1),
        NOW,
        searchRunIds(),
        true,
      );
  };

  describe('holding out', () => {
    const SET = aSet(10);

    const holdingOut = (
      rounds: readonly (readonly string[])[] = [['one', 'two']],
      objective: SearchObjective = 'success',
      perIteration = 2,
    ): Search => {
      const runIds = searchRunIds();
      let search = searching(
        aSearch({
          budget: aBudget({ iterations: rounds.length, perIteration }),
          objective,
        }),
        runIds,
      );

      for (const [place, names] of rounds.entries()) {
        search = iterated(search, place + 1, names, runIds);
      }
      search.pullEvents();

      return search;
    };

    const seedRan = () =>
      replayedAs(
        replayFor(SET, 'replay_seed', 'candidate_live', null, true),
        () => 'completed',
        3,
      );

    const candidateRan = (
      search: Search,
      name: string,
      cost: number,
      failing = 0,
    ) => {
      const failed = new Set(
        search.split.searchedRuns.slice(0, failing).map((each) => each.value),
      );

      return replayedAs(
        replayFor(
          SET,
          `replay_${name}`,
          `candidate_${name}`,
          search.split.searchedRuns,
        ),
        (original) => (failed.has(original) ? 'failed' : 'completed'),
        cost,
      );
    };

    const heldOutIds = () => {
      let count = 0;

      return () => ReplayId.of(`held_out_${++count}`);
    };

    it('holds out only the candidates on the frontier, then finishes once their held-out replays ended', () => {
      const search = holdingOut();
      const heldOutSearch = search.heldOutFrom(
        scoresOf(
          search,
          [
            seedRan().outcome(),
            candidateRan(search, 'one', 1).outcome(),
            candidateRan(search, 'two', 2).outcome(),
          ],
          0.05,
        ),
        heldOutIds(),
        later(2),
      );

      expect(heldOutSearch.current).toBe('holding-out');
      expect(
        heldOutSearch.heldOut.map((each) => [
          each.candidateId.value,
          each.replay.replayId.value,
        ]),
      ).toEqual([['candidate_one', 'held_out_1']]);

      const finished = heldOutSearch.recordReplayEndState(
        ReplayId.of('held_out_1'),
        'finished',
        charged(1),
        later(3),
        searchRunIds(),
        true,
      );

      expect(finished.current).toBe('finished');
      expect(finished.stopReason).toBe('iterations-spent');
      expect(finished.endedAt).toEqual(later(3));
      expect(finished.pullEvents()).toEqual([
        new SearchReplaysPlanned(
          SEARCH_ID,
          finished.workspaceId,
          [ReplayId.of('held_out_1')],
          finished.station.lineId,
        ),
        new SearchEnded(
          SEARCH_ID,
          finished.workspaceId,
          'finished',
          'iterations-spent',
          null,
          [],
        ),
      ]);
    });

    it('holds out at most its per-iteration number, the best searched first', () => {
      const search = holdingOut([['best', 'good'], ['cheap']]);
      const heldOutSearch = search.heldOutFrom(
        scoresOf(
          search,
          [
            seedRan().outcome(),
            candidateRan(search, 'best', 3).outcome(),
            candidateRan(search, 'good', 2, 1).outcome(),
            candidateRan(search, 'cheap', 1, 2).outcome(),
          ],
          0.05,
        ),
        heldOutIds(),
        NOW,
      );

      expect(
        heldOutSearch.heldOut.map((each) => each.candidateId.value),
      ).toEqual(['candidate_best', 'candidate_good']);
    });

    it('holds out, when it looks for cost, only candidates cheaper than the seed that succeed as often as it, leaving out those clearly worse', () => {
      const ran = (search: Search) => [
        seedRan(),
        candidateRan(search, 'best', 3),
        candidateRan(search, 'cheapworse', 0.5, 5),
        candidateRan(search, 'cheap', 1, 1),
      ];
      const heldOutOf = (objective: SearchObjective) => {
        const search = holdingOut(
          [['best', 'cheapworse', 'cheap']],
          objective,
          3,
        );

        return search
          .heldOutFrom(
            scoresOf(
              search,
              ran(search).map((each) => each.outcome()),
              0.05,
            ),
            heldOutIds(),
            NOW,
          )
          .heldOut.map((each) => each.candidateId.value);
      };

      expect(heldOutOf('cost')).toEqual(['candidate_cheap']);
      expect(heldOutOf('success')).toEqual([
        'candidate_best',
        'candidate_cheap',
        'candidate_cheapworse',
      ]);
    });

    it('finishes at once when no candidate beat the seed anywhere', () => {
      const search = holdingOut([['worse']]);

      expect(
        search.heldOutFrom(
          scoresOf(
            search,
            [
              seedRan().outcome(),
              candidateRan(search, 'worse', 5, 3).outcome(),
            ],
            0.05,
          ),
          heldOutIds(),
          NOW,
        ).current,
      ).toBe('finished');
    });

    it('holds out only by the scores of its own replays', () => {
      const search = holdingOut();
      const other = holdingOut([['one']]);
      const replays = [seedRan(), candidateRan(other, 'one', 1)];
      const scores = scoresOf(
        other,
        replays.map((each) => each.outcome()),
        0.05,
      );

      expect(() =>
        search.heldOutFrom(
          {
            ...scores,
            seed: { ...scores.seed, replayId: ReplayId.of('replay_other') },
          },
          heldOutIds(),
          NOW,
        ),
      ).toThrow(InvalidSearchError);
    });

    it('holds out once, and only after it stopped searching', () => {
      const search = holdingOut();
      const replays = [
        seedRan(),
        candidateRan(search, 'one', 1),
        candidateRan(search, 'two', 2),
      ];

      const once = search.heldOutFrom(
        scoresOf(
          search,
          replays.map((each) => each.outcome()),
          0.05,
        ),
        heldOutIds(),
        NOW,
      );

      expect(() =>
        once.heldOutFrom(
          scoresOf(
            once,
            replays.map((each) => each.outcome()),
            0.05,
          ),
          heldOutIds(),
          NOW,
        ),
      ).toThrow(InvalidSearchError);
      expect(() =>
        searching().heldOutFrom(
          scoresOf(
            searching(),
            replays.map((each) => each.outcome()),
            0.05,
          ),
          heldOutIds(),
          NOW,
        ),
      ).toThrow(InvalidSearchError);
    });

    it('finishes once its held-out replays end', () => {
      expect(holdingOutFinished().current).toBe('finished');
    });

    it('takes what a held-out replay spent after it ended', () => {
      const search = holdingOut()
        .heldOutFrom(
          scoresOf(
            holdingOut(),
            [
              seedRan().outcome(),
              candidateRan(holdingOut(), 'one', 1).outcome(),
            ],
            0.05,
          ),
          heldOutIds(),
          NOW,
        )
        .recordReplayEndState(
          ReplayId.of('held_out_1'),
          'stopped',
          charged(1),
          NOW,
          searchRunIds(),
          true,
        );
      const grown = search.replaySpent(ReplayId.of('held_out_1'), charged(1.5));

      expect(grown.heldOut[0]?.replay.spent?.amount).toBe(1.5);
      expect(grown.replaySpent(ReplayId.of('held_out_1'), charged(1.2))).toBe(
        grown,
      );
    });
  });

  describe('picking', () => {
    it('proposes a pick its held-out control could not tell on for a canary, as a canary proposal goes on (R10-31)', () => {
      const finished = holdingOutFinished();
      const proofOf = (losses: readonly number[]) => ({
        candidateId: CandidateId.of('candidate_one'),
        pattern: null,
        control: catastropheBoundOf(
          losses.map((loss) => ({ candidate: 1 - loss, baseline: 1 })),
          controlSizingOf(0.1, 0.25, { candidate: 2, seed: 2 }),
        ),
      });
      const pickOf = (losses: readonly number[]) =>
        finished.picked({
          outcome: 'picked',
          candidateId: CandidateId.of('candidate_one'),
          proofs: [proofOf(losses)],
        });

      expect(pickOf([0, 0, 0]).pick).toMatchObject({ forCanary: true });
      expect(pickOf([0, 0, 0]).goesToCanary).toBe(true);
      expect(pickOf([0, 0, 0]).controlUntold).toBe(true);
      expect(pickOf(Array(10).fill(0)).pick).not.toHaveProperty('forCanary');
      expect(pickOf(Array(10).fill(0)).goesToCanary).toBe(false);
      expect(pickOf(Array(10).fill(0)).controlUntold).toBe(false);
    });

    it('records one pick once it finished: a candidate it proposed, or why it declined', () => {
      const finished = holdingOutFinished();

      expect(finished.current).toBe('finished');
      finished.pullEvents();

      const picked = finished.picked({
        outcome: 'picked',
        candidateId: CandidateId.of('candidate_one'),
      });

      expect(picked.pick).toEqual({
        outcome: 'picked',
        candidateId: CandidateId.of('candidate_one'),
      });
      expect(picked.pullEvents()).toEqual([
        new SearchCandidatePicked(
          SEARCH_ID,
          picked.workspaceId,
          CandidateId.of('candidate_one'),
        ),
      ]);
      expect(
        finished
          .picked({ outcome: 'declined', reason: 'likely-overfit' })
          .pullEvents(),
      ).toEqual([
        new SearchPickDeclined(SEARCH_ID, picked.workspaceId, 'likely-overfit'),
      ]);
      expect(() =>
        picked.picked({ outcome: 'declined', reason: 'no-candidate' }),
      ).toThrow(InvalidSearchError);
      expect(() =>
        finished.picked({
          outcome: 'picked',
          candidateId: CandidateId.of('candidate_none'),
        }),
      ).toThrow(InvalidSearchError);
      expect(() =>
        searching().picked({ outcome: 'declined', reason: 'no-candidate' }),
      ).toThrow(InvalidSearchError);
    });

    it('withdraws a pick it made, saying why, and nothing else', () => {
      const finished = holdingOutFinished();
      const picked = finished.picked({
        outcome: 'picked',
        candidateId: CandidateId.of('candidate_one'),
      });

      picked.pullEvents();

      const withdrawn = picked.pickWithdrawn('pull-request-open');

      // Another config pull request opened first: the pick waits for it (R11-P1-104).
      expect(withdrawn.pick).toEqual({
        outcome: 'declined',
        reason: 'pull-request-open',
      });
      expect(withdrawn.waitsForPullRequest).toBe(true);
      expect(withdrawn.pullEvents()).toEqual([
        new SearchPickDeclined(
          SEARCH_ID,
          picked.workspaceId,
          'pull-request-open',
        ),
      ]);
      expect(() => withdrawn.pickWithdrawn('pull-request-open')).toThrow(
        InvalidSearchError,
      );
    });

    it('picks again once the config pull request it waited for merged or closed, on the live config as it is now, and tells it as a first pick (R11-P1-104)', () => {
      const finished = holdingOutFinished();
      const waiting = finished.picked(
        { outcome: 'declined', reason: 'pull-request-open' },
        later(10),
      );
      const seed = { fingerprint: finished.seed.fingerprint, status: null };
      const moved = {
        fingerprint: StationFingerprint.of('f'.repeat(64)),
        status: null,
      };
      const one = {
        outcome: 'picked',
        candidateId: CandidateId.of('candidate_one'),
      } as const;

      expect(waiting.pick?.decidedAt).toEqual(later(10));

      waiting.pullEvents();

      expect(
        waiting.repicked(
          { outcome: 'declined', reason: 'pull-request-open' },
          seed,
          later(20),
        ),
      ).toBe(waiting);

      const picked = waiting.repicked(one, seed, later(20));

      // Made again, and when: its config pull request is to open.
      expect(picked.pick).toEqual({
        ...one,
        repicked: true,
        decidedAt: later(20),
      });
      expect(picked.waitsForPullRequest).toBe(false);
      expect(picked.pullEvents()).toEqual([
        new SearchCandidatePicked(
          SEARCH_ID,
          picked.workspaceId,
          CandidateId.of('candidate_one'),
        ),
      ]);
      expect(picked.pickOpened().pick).toEqual({
        ...one,
        decidedAt: later(20),
      });

      // The live config moved on the fields the fix writes, or Spotlight cannot tell them: its proof does not hold.
      const changed = waiting.repicked(one, moved, later(20));

      expect(changed.pick).toEqual({
        outcome: 'declined',
        reason: 'live-changed',
        decidedAt: later(20),
      });
      expect(changed.pullEvents()).toEqual([
        new SearchPickDeclined(SEARCH_ID, picked.workspaceId, 'live-changed'),
      ]);
      expect(() =>
        picked.repicked(
          { outcome: 'declined', reason: 'no-candidate' },
          seed,
          later(30),
        ),
      ).toThrow(InvalidSearchError);
    });

    it('picks again a pick superseded by mistake, or waits again, told to no one twice, when another config pull request is open (R11-P1-105)', () => {
      const finished = holdingOutFinished();
      const superseded = finished
        .picked({ outcome: 'declined', reason: 'pull-request-open' })
        .superseded(later(10));
      const seed = { fingerprint: finished.seed.fingerprint, status: null };

      superseded.pullEvents();

      expect(superseded.isSuperseded).toBe(true);
      expect(superseded.pick?.decidedAt).toEqual(later(10));

      const picked = superseded.repicked(
        { outcome: 'picked', candidateId: CandidateId.of('candidate_one') },
        seed,
        later(20),
      );

      expect(picked.pick).toMatchObject({ outcome: 'picked' });
      expect(picked.pullEvents().map((each) => each.kind)).toEqual([
        'search.candidate-picked',
      ]);

      // The new pick's proofs, none here, replace the superseded pick's.
      const proofs = [] as const;
      const waitingAgain = superseded.repicked(
        { outcome: 'declined', reason: 'pull-request-open', proofs },
        seed,
        later(20),
      );

      expect(waitingAgain.waitsForPullRequest).toBe(true);
      expect(waitingAgain.isSuperseded).toBe(false);
      // The new pick whole, and no notice again.
      expect(waitingAgain.pick).toEqual({
        outcome: 'declined',
        reason: 'pull-request-open',
        proofs,
        decidedAt: later(20),
      });
      expect(waitingAgain.pullEvents()).toEqual([]);
      expect(waitingAgain.superseded(later(30)).isSuperseded).toBe(true);
      expect(() =>
        picked.repicked(
          { outcome: 'declined', reason: 'no-candidate' },
          seed,
          later(30),
        ),
      ).toThrow(InvalidSearchError);
    });

    it('ends a pick that waits for another config pull request as superseded, once another search of the station has a newer result (R11-P1-104)', () => {
      const waiting = holdingOutFinished().picked({
        outcome: 'declined',
        reason: 'pull-request-open',
      });

      waiting.pullEvents();

      const superseded = waiting.superseded(later(10));

      expect(superseded.pick).toMatchObject({
        outcome: 'declined',
        reason: 'superseded',
        decidedAt: later(10),
      });
      expect(superseded.waitsForPullRequest).toBe(false);
      expect(superseded.pullEvents()).toEqual([
        new SearchPickDeclined(SEARCH_ID, waiting.workspaceId, 'superseded'),
      ]);
      expect(() => superseded.superseded(later(11))).toThrow(
        InvalidSearchError,
      );
    });

    // A pick that waits, and fails to be made again on each hourly pass from one time to another.
    const failingHourly = (
      search: Search,
      from: number,
      to: number,
      lasting = true,
    ): Search => {
      let failing = search;

      for (let at = from; at <= to; at += HOUR) {
        failing = failing.repickFailed(later(at), lasting);
      }

      return failing;
    };
    const waitingPick = (): Search => {
      const waiting = holdingOutFinished().picked({
        outcome: 'declined',
        reason: 'pull-request-open',
      });

      waiting.pullEvents();

      return waiting;
    };

    it('keeps a pick that waits while it could not be made again for less than 3 days, and clears that once it is made again (R11-P1-105)', () => {
      const failing = failingHourly(waitingPick(), HOUR, 3 * DAY);

      expect(failing.waitsForPullRequest).toBe(true);
      expect(failing.pick?.repickFailure).toEqual({
        since: later(HOUR),
        lastingSince: later(HOUR),
        last: later(3 * DAY),
      });
      expect(failing.pullEvents()).toEqual([]);

      const again = failing.repicked(
        { outcome: 'declined', reason: 'pull-request-open' },
        null,
        later(3 * DAY + 1),
      );

      expect(again.waitsForPullRequest).toBe(true);
      expect(again.pick?.repickFailure).toBeUndefined();
      expect(again.pullEvents()).toEqual([]);
    });

    it('ends a pick that waits once it could not be made again for 3 days, so its station takes new searches again (R11-P1-105)', () => {
      const ended = failingHourly(waitingPick(), HOUR, 3 * DAY + HOUR);

      expect(ended.pick).toMatchObject({
        outcome: 'declined',
        reason: 'repick-failed',
        decidedAt: later(3 * DAY + HOUR),
      });
      expect(ended.pullEvents()).toEqual([
        new SearchPickDeclined(SEARCH_ID, ended.workspaceId, 'repick-failed'),
      ]);
      expect(() => ended.repickFailed(later(3 * DAY + 2 * HOUR), true)).toThrow(
        InvalidSearchError,
      );
    });

    it('counts the failed tries from the start again after a gap with no try, as while another config pull request stayed open (R11-P1-105)', () => {
      // One failed try, then 3 days with no turn, then a failed try again.
      const failing = waitingPick()
        .repickFailed(later(HOUR), true)
        .repickFailed(later(3 * DAY + 2 * HOUR), true);

      expect(failing.waitsForPullRequest).toBe(true);
      expect(failing.pick?.repickFailure).toEqual({
        since: later(3 * DAY + 2 * HOUR),
        lastingSince: later(3 * DAY + 2 * HOUR),
        last: later(3 * DAY + 2 * HOUR),
      });
    });

    it('ends a pick that waits after 14 days of errors that clear by themselves, and after 3 days from the first that does not (R11-P1-105)', () => {
      const clearing = failingHourly(waitingPick(), HOUR, 14 * DAY, false);

      expect(clearing.waitsForPullRequest).toBe(true);
      expect(clearing.pick?.repickFailure).toEqual({
        since: later(HOUR),
        last: later(14 * DAY),
      });
      expect(
        clearing.repickFailed(later(14 * DAY + HOUR), false).pick,
      ).toMatchObject({ reason: 'repick-failed' });

      const lasting = failingHourly(
        failingHourly(waitingPick(), HOUR, 5 * DAY, false),
        5 * DAY + HOUR,
        8 * DAY,
      );

      expect(lasting.waitsForPullRequest).toBe(true);
      expect(
        lasting.repickFailed(later(8 * DAY + HOUR), false).pick,
      ).toMatchObject({ reason: 'repick-failed' });
    });

    it('lets a person take the best candidate it left to a person, and no other decline (R11-P3-25)', () => {
      const finished = holdingOutFinished();
      const left = finished.picked({
        outcome: 'declined',
        reason: 'needs-a-person',
        leftToAPerson: CandidateId.of('candidate_one'),
      });

      left.pullEvents();

      const taken = left.leftCandidateTaken(
        BY,
        finished.seed.fingerprint,
        later(1),
      );

      expect(taken.pick).toEqual({
        outcome: 'picked',
        candidateId: CandidateId.of('candidate_one'),
        decidedAt: later(1),
      });
      expect(taken.pullEvents()).toEqual([
        new SearchCandidatePicked(
          SEARCH_ID,
          taken.workspaceId,
          CandidateId.of('candidate_one'),
          BY,
        ),
      ]);
      expect(() =>
        taken.leftCandidateTaken(BY, finished.seed.fingerprint, later(2)),
      ).toThrow(NoLeftCandidateError);
      expect(() =>
        finished
          .picked({ outcome: 'declined', reason: 'needs-a-person' })
          .leftCandidateTaken(BY, finished.seed.fingerprint, later(2)),
      ).toThrow(NoLeftCandidateError);
      expect(() =>
        finished
          .picked({ outcome: 'declined', reason: 'no-candidate' })
          .leftCandidateTaken(BY, finished.seed.fingerprint, later(2)),
      ).toThrow(NoLeftCandidateError);
      expect(() =>
        finished.picked({
          outcome: 'declined',
          reason: 'needs-a-person',
          leftToAPerson: CandidateId.of('candidate_none'),
        }),
      ).toThrow(InvalidSearchError);
    });

    it('refuses a take once the station config moved on from the seed the candidate was measured against (R11-P3-25)', () => {
      const left = holdingOutFinished().picked({
        outcome: 'declined',
        reason: 'needs-a-person',
        leftToAPerson: CandidateId.of('candidate_one'),
      });

      expect(() =>
        left.leftCandidateTaken(
          BY,
          StationFingerprint.of('f'.repeat(64)),
          later(1),
        ),
      ).toThrow(LiveConfigChangedError);
      expect(() => left.leftCandidateTaken(BY, null, later(1))).toThrow(
        LiveConfigChangedError,
      );
    });
  });

  describe('ending early', () => {
    it('stops when it is turned off, cancels its run and stops its replays in progress', () => {
      const search = proposing(searching(), 1, ['one']);

      search.pullEvents();

      const stopped = search.turnOff(later(5));

      expect(stopped.current).toBe('stopped');
      expect(stopped.stopReason).toBe('turned-off');
      expect(stopped.isActive).toBe(false);
      expect(stopped.endedAt).toEqual(later(5));
      expect(stopped.pullEvents()).toEqual([
        new SearchEnded(
          SEARCH_ID,
          stopped.workspaceId,
          'stopped',
          'turned-off',
          run(1),
          [ReplayId.of('replay_one')],
        ),
      ]);
    });

    it('stops when someone asks, whoever started it, saying who, and refuses once it ended', () => {
      const search = proposing(searching(), 1, ['one']);

      search.pullEvents();

      const stopped = search.stop(later(5), BY);
      const [ended, requested] = stopped.pullEvents();

      expect(stopped.current).toBe('stopped');
      expect(stopped.stopReason).toBe('requested');
      expect(ended).toEqual(
        new SearchEnded(
          SEARCH_ID,
          stopped.workspaceId,
          'stopped',
          'requested',
          run(1),
          [ReplayId.of('replay_one')],
        ),
      );
      expect(instanceOf(SearchStopRequested, requested).change).toMatchObject({
        resource: 'replay-search',
        action: 'updated',
        by: BY,
      });
      expect(() => stopped.stop(later(6), BY)).toThrow(SearchEndedError);
    });

    it('stops its seed replay when turned off while seeding', () => {
      const stopped = aSearch().turnOff(NOW);

      expect(instanceOf(SearchEnded, stopped.pullEvents()[0]).stopping).toEqual(
        [SEED],
      );
    });

    it('gives the station to a pattern’s search once its seed measured the calibration it was started for, and only when it is scheduled and no one asked it anything (DOP-34)', () => {
      const calibrating = aSearch({ calibrates: true });

      expect(calibrating.givesWayToPattern).toBe('once-calibrated');
      expect(calibrating.supersededByPattern(NOW)).toBe(calibrating);
      expect(aSearch().givesWayToPattern).toBe('now');
      expect(aSearch({ requestedBy: 'user_asking' }).givesWayToPattern).toBe(
        null,
      );

      const calibrated = searching(aSearch({ calibrates: true }));

      expect(calibrated.givesWayToPattern).toBe('now');

      const asked = calibrated.ask(
        SearchAsk.of({
          id: CandidateId.of('ask_changelog'),
          name: CandidateName.searched('changelog'),
          hypothesis: Hypothesis.of('The agents keep skipping the CHANGELOG.'),
          requestedBy: UserId.of('user_asking'),
          from: calibrated.askIteration,
        }),
      );

      expect(asked.givesWayToPattern).toBe(null);
    });

    it('stops without a verdict when a pattern’s search takes the station, cancelling its run and replays (DOP-34)', () => {
      const search = proposing(searching(aSearch({ calibrates: true })), 1, [
        'one',
      ]);

      search.pullEvents();

      const superseded = search.supersededByPattern(later(5));

      expect(superseded.stopReason).toBe('superseded');
      expect(isWithoutAVerdict('superseded')).toBe(true);
      expect(superseded.givesWayToPattern).toBe(null);
      expect(superseded.pullEvents()).toEqual([
        new SearchEnded(
          SEARCH_ID,
          superseded.workspaceId,
          'stopped',
          'superseded',
          run(1),
          [ReplayId.of('replay_one')],
        ),
      ]);
    });

    it('changes nothing once it ended', () => {
      const stopped = searching().turnOff(NOW);

      expect(stopped.turnOff(later(1))).toBe(stopped);
    });

    it('ends when its station is gone, once', () => {
      const gone = searching().stationLeft(NOW);

      expect(gone.stopReason).toBe('station-gone');
      expect(gone.stationLeft(later(1))).toBe(gone);
    });

    it('takes no more candidates once ended, though word of its replays still arrives', () => {
      const runIds = searchRunIds();
      const stopped = proposing(searching(aSearch(), runIds), 1, [
        'one',
      ]).turnOff(NOW);

      expect(() =>
        stopped.acceptProposal(run(1), proposal('two'), null),
      ).toThrow(SearchIterationClosedError);

      const noted = endingReplays(stopped, ['one'], 'stopped', runIds)
        .recordRunEnd(
          run(1),
          { failed: false, started: true },
          later(1),
          runIds,
        )
        .recordAgentSpend(run(1), NO_SPEND, later(1), runIds);

      expect(noted.current).toBe('stopped');
      expect(noted.iterations).toHaveLength(1);
      expect(noted.spent.amount).toBe(6);
    });

    it('is deleted with its team', () => {
      expect(searching().delete().isDeleted).toBe(true);
    });
  });

  it('is wanted no more once it was stopped as requested, turned off or replaced, for no other reason to end', () => {
    const search = aSearch();
    const stopped = search.stop(NOW, BY);
    const endedFor = (stopReason: SearchStopReason): Search =>
      Search.rehydrate({
        id: search.id,
        station: search.station,
        setId: search.setId,
        agent: search.agent,
        budget: search.budget,
        objective: search.objective,
        aim: null,
        split: search.split,
        calibrates: false,
        seed: search.seed,
        stage: { ...present(stageStopped(stopped)), stopReason },
        iterations: [],
        asks: [],
        trigger: 'schedule',
        startedAt: NOW,
        version: 1,
        judgeSpends: [],
      });

    expect(search.wantedNoMore).toBe(false);
    expect(
      SEARCH_STOP_REASONS.filter((reason) => endedFor(reason).wantedNoMore),
    ).toEqual(['turned-off', 'superseded', 'requested']);
  });

  it('rejects a stored search whose iterations skip a number', () => {
    const runIds = searchRunIds();
    const search = iterated(searching(aSearch(), runIds), 1, ['one'], runIds);
    const state = {
      id: search.id,
      station: search.station,
      setId: search.setId,
      agent: search.agent,
      budget: search.budget,
      objective: search.objective,
      aim: null,
      split: search.split,
      calibrates: false,
      seed: search.seed,
      stage: search.stage,
      asks: [],
      trigger: 'schedule' as const,
      startedAt: NOW,
      version: 1,
      judgeSpends: [],
    };

    expect(() =>
      Search.rehydrate({
        ...state,
        iterations: search.iterations.slice(1),
      }),
    ).toThrow(InconsistentStateError);
    expect(
      Search.rehydrate({ ...state, iterations: search.iterations }).iterations,
    ).toHaveLength(2);
  });
});

describe('a search that a person asked for', () => {
  const asked = (name: string, by = 'user_asking') =>
    SearchRequest.of({
      candidateId: CandidateId.of(`candidate_${name}`),
      name: CandidateName.searched(name),
      requestedBy: UserId.of(by),
    });

  it('replays the requested candidate as its first iteration, with no agent run, then holds it out', () => {
    const runIds = searchRunIds();
    const search = searching(
      aSearch({
        budget: aBudget({ iterations: 1 }),
        requestedBy: 'user_asking',
      }),
      runIds,
    );

    expect(search.wantedIteration?.kind).toBe('request');
    expect(search.activeRun).toBeNull();

    const taken = search.requestsTaken(
      () => ReplayId.of('replay_asked'),
      NOW,
      runIds,
    );

    expect(taken.requests).toEqual([]);
    expect(taken.proposals.map((each) => each.requestedBy?.value)).toEqual([
      'user_asking',
    ]);
    expect(taken.requesters.map((each) => each.value)).toEqual(['user_asking']);
    expect(endingReplays(taken, ['asked'], 'finished', runIds).current).toBe(
      'holding-out',
    );
  });

  it('replays the requested candidate on the runs its seed scored before the ceiling stopped it, spending what the seed left', () => {
    const runIds = searchRunIds();
    const capped = aSearch({
      budget: aBudget({ iterations: 1 }),
      requestedBy: 'user_asking',
    }).recordReplayEndState(
      SEED,
      'ceiling-reached',
      charged(20),
      NOW,
      runIds,
      false,
    );

    expect(capped.current).toBe('searching');
    expect(capped.wantedIteration?.kind).toBe('request');

    const taken = capped.requestsTaken(
      () => ReplayId.of('replay_asked'),
      NOW,
      runIds,
    );
    const scored = taken.split.searchedRuns.slice(0, 2);
    const terms = present(
      taken.plannedReplay(ReplayId.of('replay_asked'), scored),
    );

    expect(terms.runSubset).toEqual(scored);
    expect(terms.ceiling).toEqual(
      usd(20)
        .plus(taken.ceilingSplit.heldOutReserve)
        .leftUnder(taken.budget.ceiling),
    );
    expect(
      present(taken.plannedReplay(ReplayId.of('replay_asked'), null)).runSubset,
    ).toEqual(taken.split.searchedRuns);
  });

  it('still ends at its ceiling when its seed left nothing for the requested candidate', () => {
    const spent = aSearch({ requestedBy: 'user_asking' }).recordReplayEndState(
      SEED,
      'ceiling-reached',
      charged(100),
      NOW,
      searchRunIds(),
      false,
    );

    expect(spent.current).toBe('finished');
    expect(spent.stopReason).toBe('ceiling-reached');
  });

  it('still ends at its ceiling when the seed it stopped scored no run', () => {
    const capped = aSearch({ requestedBy: 'user_asking' }).recordReplayEndState(
      SEED,
      'ceiling-reached',
      charged(20),
      NOW,
      searchRunIds(),
      false,
      true,
    );

    expect(capped.current).toBe('finished');
    expect(capped.stopReason).toBe('ceiling-reached');
  });

  it('takes a request into the next iteration of a running search instead of an agent run', () => {
    const runIds = searchRunIds();
    const search = searching(
      aSearch({ budget: aBudget({ iterations: 3 }) }),
      runIds,
    );

    expect(search.requestIteration).toBe(2);

    const next = iterated(
      search.request(asked('asked')),
      1,
      ['one'],
      runIds,
      'finished',
    );

    expect(next.wantedIteration?.kind).toBe('request');
    expect(next.wantedIteration?.number).toBe(2);
  });

  it('takes no request once its last iteration began', () => {
    const search = searching(aSearch({ budget: aBudget({ iterations: 1 }) }));

    expect(search.takesRequests).toBe(false);
    expect(() => search.request(asked('asked'))).toThrow(
      SearchTakesNoRequestsError,
    );
  });

  it('replays a waiting requested candidate before the ceiling ends it', () => {
    const spending = (asking: boolean) => {
      const runIds = searchRunIds();
      const proposed = proposing(
        searching(aSearch({ budget: aBudget({ iterations: 3 }) }), runIds),
        1,
        ['one'],
      );

      return endingReplays(
        (asking ? proposed.request(asked('asked')) : proposed)
          .recordRunEnd(
            run(1),
            { failed: false, started: true },
            later(1),
            runIds,
          )
          .recordAgentSpend(run(1), NO_SPEND, later(1), runIds),
        ['one'],
        'finished',
        runIds,
        80,
      );
    };

    expect(spending(false).current).not.toBe('searching');
    expect(spending(true).wantedIteration?.kind).toBe('request');
  });

  it('takes no request once it cannot afford another iteration', () => {
    const runIds = searchRunIds();
    const spent = endingReplays(
      proposing(
        searching(aSearch({ budget: aBudget({ iterations: 3 }) }), runIds),
        1,
        ['one'],
      ),
      ['one'],
      'finished',
      runIds,
      80,
    );

    expect(spent.current).toBe('searching');
    expect(spent.takesRequests).toBe(false);
  });

  it('drops a waiting requested candidate when it ends first, and still knows who asked', () => {
    const search = searching(aSearch({ budget: aBudget({ iterations: 3 }) }))
      .request(asked('asked'))
      .turnOff(later(1));

    expect(search.requests).toEqual([]);
    expect(search.dropped.map((each) => each.name.value)).toEqual(['asked']);
    expect(search.requesters.map((each) => each.value)).toEqual([
      'user_asking',
    ]);
  });

  it('starts without a search agent only to replay one requested iteration', () => {
    const set = aSet(10);
    const starting = (trigger: 'schedule' | 'request') =>
      Search.start({
        id: SEARCH_ID,
        calibrates: false,
        set: set.snapshot,
        agent: null,
        budget: SearchBudget.agentless({
          ceiling: Money.ceiling(100, 'USD'),
          repeats: null,
        }),
        objective: 'success',
        split: HeldOutSplit.drawn({
          searchId: SEARCH_ID,
          entries: set.entries,
          hash: sha256,
        }),
        seed: { candidate: candidateOf('live').asSeed, replayId: SEED },
        trigger,
        requests: trigger === 'request' ? [asked('asked')] : [],
        at: NOW,
        by: BY,
      });

    expect(starting('request').agent).toBeNull();
    expect(() => starting('schedule')).toThrow(InvalidSearchError);
  });

  it('rejects a stored search that a person asked for but that holds no candidate they asked for', () => {
    const search = searching(aSearch({ budget: aBudget({ iterations: 3 }) }));
    const state = {
      id: search.id,
      station: search.station,
      setId: search.setId,
      agent: search.agent,
      budget: search.budget,
      objective: search.objective,
      aim: null,
      split: search.split,
      calibrates: false,
      seed: search.seed,
      iterations: search.iterations,
      asks: [],
      trigger: 'schedule' as const,
      startedAt: NOW,
      version: 1,
      judgeSpends: [],
    };

    expect(Search.rehydrate({ ...state, stage: search.stage }).trigger).toBe(
      'schedule',
    );
    expect(() =>
      Search.rehydrate({ ...state, stage: search.stage, trigger: 'request' }),
    ).toThrow(InconsistentStateError);
  });

  it('stops once no one asks for its candidates any more, and goes on while someone does (R8-22)', () => {
    const search = aSearch({ requestedBy: 'user_asking' }).request(
      asked('other'),
    );
    const scheduled = aSearch();

    expect(search.withdrawn(['asked'], later(1), BY)).toBe(search);
    expect(scheduled.withdrawn(['asked'], later(1), BY)).toBe(scheduled);

    const stopped = search.withdrawn(['asked', 'other'], later(1), BY);

    expect(stopped.current).toBe('stopped');
    expect(stopped.stopReason).toBe('requested');
    expect(stopped.withdrawn(['asked', 'other'], later(2), BY)).toBe(stopped);
  });

  it('refuses a request whose name another candidate has', () => {
    const search = proposing(
      searching(aSearch({ budget: aBudget({ iterations: 3 }) })),
      1,
      ['one'],
    );

    expect(() => search.request(asked('one'))).toThrow(
      SearchCandidateNameTakenError,
    );
  });
});

describe('a search asked to fix a problem without a change of its own', () => {
  const askOf = (name: string, from = 1) =>
    SearchAsk.of({
      id: CandidateId.of(`ask_${name}`),
      name: CandidateName.searched(name),
      hypothesis: Hypothesis.of('The agents keep skipping the CHANGELOG.'),
      requestedBy: UserId.of('user_asking'),
      from,
    });
  const set = aSet(10);
  const startedWith = (
    asks: readonly SearchAsk[],
    agent: typeof AGENT | null = AGENT,
  ) =>
    Search.start({
      id: SEARCH_ID,
      calibrates: false,
      set: set.snapshot,
      agent,
      budget: agent
        ? aBudget()
        : SearchBudget.agentless({
            ceiling: Money.ceiling(100, 'USD'),
            repeats: null,
          }),
      objective: 'success',
      split: HeldOutSplit.drawn({
        searchId: SEARCH_ID,
        entries: set.entries,
        hash: sha256,
      }),
      seed: { candidate: candidateOf('live').asSeed, replayId: SEED },
      trigger: 'request',
      requests: [],
      asks,
      at: NOW,
      by: BY,
    });

  it('stops once none of its asks is wanted any more (R8-22)', () => {
    const search = startedWith([askOf('pattern-a'), askOf('pattern-b')]);

    expect(search.withdrawn(['pattern-a'], later(1), BY)).toBe(search);
    expect(
      search.withdrawn(['pattern-a', 'pattern-b'], later(1), BY).current,
    ).toBe('stopped');
  });

  it('starts with an agent proposal iteration and no candidate of its own, and holds the ask', () => {
    const search = searching(startedWith([askOf('pattern-a')]));

    expect(search.wantedIteration?.kind).toBe('propose');
    expect(search.activeRun).not.toBeNull();
    expect(search.proposals).toEqual([]);
    expect(search.asks.map((each) => each.name.value)).toEqual(['pattern-a']);
    expect(search.openingRequest?.value).toBe('ask_pattern-a');
    expect(search.holdsRequest(CandidateId.of('ask_pattern-a'))).toBe(true);
  });

  it('needs a search agent to answer an ask', () => {
    expect(() => startedWith([askOf('pattern-a')], null)).toThrow(
      InvalidSearchError,
    );
  });

  it('takes an ask for the iteration still to come, and refuses one once no proposal iteration is left', () => {
    const search = searching(aSearch({ budget: aBudget({ iterations: 2 }) }));

    expect(search.askIteration).toBe(2);
    expect(() => search.ask(askOf('pattern-a', 1))).toThrow(
      SearchTakesNoRequestsError,
    );

    const asked = search.ask(askOf('pattern-a', 2));

    expect(
      asked.earlierAsk(
        UserId.of('user_asking'),
        CandidateName.searched('pattern-a'),
        null,
      )?.from,
    ).toBe(2);
    expect(() => asked.ask(askOf('pattern-a', 2))).toThrow(
      SearchCandidateNameTakenError,
    );
    expect(() => proposing(asked, 1, ['pattern-a'])).toThrow(
      SearchCandidateNameTakenError,
    );

    const last = searching(aSearch({ budget: aBudget({ iterations: 1 }) }));

    expect(last.takesAsks).toBe(false);
    expect(() => last.ask(askOf('pattern-b', 2))).toThrow(
      SearchTakesNoRequestsError,
    );
  });

  it('is briefed once an agent iteration it asks of runs, and answered once the agent proposes a candidate there', () => {
    const fresh = startedWith([askOf('pattern-a')]);
    const ask = present(fresh.asks[0]);
    const search = searching(fresh);

    expect(fresh.briefed(ask)).toBe(false);
    expect(search.agentProposedFor(ask)).toBe(false);
    expect(proposing(search, 1, ['skip-nothing']).agentProposedFor(ask)).toBe(
      true,
    );
  });

  it('asks of the agent iteration after the one waiting requested candidates take, and never counts their candidates as an answer', () => {
    const search = searching(
      aSearch({
        budget: aBudget({ iterations: 3 }),
        requestedBy: 'user_asking',
      }),
    );

    expect(search.wantedIteration?.kind).toBe('request');
    expect(search.askIteration).toBe(2);

    const asked = search.ask(askOf('pattern-a', 2));
    const ask = present(asked.asks[0]);
    const taken = asked.requestsTaken(
      () => ReplayId.of('replay_requested'),
      NOW,
      searchRunIds(),
    );

    expect(taken.proposals).toHaveLength(1);
    expect(taken.agentProposedFor(ask)).toBe(false);
    expect(taken.briefed(ask)).toBe(false);
    expect(
      searching(
        aSearch({
          budget: aBudget({ iterations: 1 }),
          requestedBy: 'user_asking',
        }),
      ).takesAsks,
    ).toBe(false);
  });

  describe('while an ask waits for its iteration', () => {
    const requestOf = (name: string) =>
      SearchRequest.of({
        candidateId: CandidateId.of(`candidate_${name}`),
        name: CandidateName.searched(name),
        requestedBy: UserId.of('user_asking'),
      });
    const nothingIn = (
      search: Search,
      number: number,
      runIds: () => RunId,
    ): Search =>
      search
        .recordRunEnd(
          run(number),
          { failed: false, started: true },
          later(number),
          runIds,
        )
        .recordAgentSpend(run(number), NO_SPEND, later(number), runIds);
    // Its first iteration came to nothing, and the ask came during its second.
    const askedInSecond = (iterations: number, runIds: () => RunId): Search =>
      nothingIn(
        searching(aSearch({ budget: aBudget({ iterations }) }), runIds),
        1,
        runIds,
      ).ask(askOf('pattern-a', 3));

    it('refuses a request that would take the last iteration from it', () => {
      const search = searching(aSearch({ budget: aBudget({ iterations: 2 }) }));

      expect(search.takesRequests).toBe(true);

      const waiting = search.ask(askOf('pattern-a', 2));

      expect(waiting.takesRequests).toBe(false);
      expect(() => waiting.request(requestOf('one'))).toThrow(
        SearchTakesNoRequestsError,
      );
    });

    it('takes a request that leaves it an iteration, and others into the same one', () => {
      const runIds = searchRunIds();
      const both = searching(
        aSearch({ budget: aBudget({ iterations: 3 }) }),
        runIds,
      )
        .ask(askOf('pattern-a', 2))
        .request(requestOf('one'))
        .request(requestOf('two'));
      const next = nothingIn(both, 1, runIds);

      expect(next.wantedIteration?.kind).toBe('request');

      const last = endingReplays(
        next.requestsTaken(
          (() => {
            const ids = ['replay_one', 'replay_two'];

            return () => ReplayId.of(ids.shift() ?? 'none');
          })(),
          later(2),
          runIds,
        ),
        ['one', 'two'],
        'finished',
        runIds,
      );

      expect(last.wantedIteration?.kind).toBe('propose');
      expect(last.wantedIteration?.number).toBe(3);
    });

    it('gives it that iteration before the search ends stalled, or looks into why', () => {
      for (const iterations of [3, 6]) {
        const runIds = searchRunIds();
        const next = nothingIn(askedInSecond(iterations, runIds), 2, runIds);

        expect(next.current).toBe('searching');
        expect(next.wantedIteration?.kind).toBe('propose');
      }
    });

    it('ends, its ceiling reached, when no money is left for that iteration', () => {
      const runIds = searchRunIds();
      const asked = searching(
        aSearch({ budget: aBudget({ iterations: 5, ceiling: 20 }) }),
        runIds,
      ).ask(askOf('pattern-a', 2));
      const over = endingReplays(
        nothingIn(proposing(asked, 1, ['costly']), 1, runIds),
        ['costly'],
        'finished',
        runIds,
        14.9,
      );

      expect(over.wantedIteration).toBeNull();
      expect(over.stopReason).toBe('ceiling-reached');
    });

    it('stalls as before once that iteration ran, whatever came of it', () => {
      const runIds = searchRunIds();
      const search = nothingIn(
        nothingIn(askedInSecond(6, runIds), 2, runIds),
        3,
        runIds,
      );

      expect(search.wantedIteration?.kind).toBe('reflect');
    });
  });

  it('rejects a stored search asked for by a person that holds neither a candidate nor an ask', () => {
    const search = searching(startedWith([askOf('pattern-a')]));
    const state = {
      id: search.id,
      station: search.station,
      setId: search.setId,
      agent: search.agent,
      budget: search.budget,
      objective: search.objective,
      aim: null,
      split: search.split,
      calibrates: false,
      seed: search.seed,
      iterations: search.iterations,
      stage: search.stage,
      trigger: 'request' as const,
      startedAt: NOW,
      version: 1,
      judgeSpends: [],
    };

    expect(Search.rehydrate({ ...state, asks: search.asks }).asks).toHaveLength(
      1,
    );
    expect(() => Search.rehydrate({ ...state, asks: [] })).toThrow(
      InconsistentStateError,
    );
  });
});

describe('a search that aims at a pattern', () => {
  const set = aSet(10);
  const ask = SearchAsk.of({
    id: CandidateId.of('ask_pattern'),
    name: CandidateName.searched('pattern-a'),
    hypothesis: Hypothesis.of('The runs call bash, which the harness lacks.'),
    requestedBy: null,
    from: 1,
  });
  const aim = PatternAim.of({
    code: '{"mode":"failing-tool-call","failure":"f"}',
    shows: 'The run calls bash, and the call fails',
    gate: 'yes',
    tasks: set.entries.slice(0, 3).map((each) => each.taskId),
    runs: [],
  });
  const startedFor = (
    input: {
      aim?: PatternAim | null;
      objective?: 'pattern' | 'success';
      budget?: SearchBudget;
      calibrates?: boolean;
    } = {},
  ) =>
    Search.start({
      id: SEARCH_ID,
      calibrates: input.calibrates ?? false,
      set: set.snapshot,
      agent: AGENT,
      budget: input.budget ?? aBudget(),
      objective: input.objective ?? 'pattern',
      aim: input.aim === undefined ? aim : input.aim,
      split: HeldOutSplit.drawn({
        searchId: SEARCH_ID,
        entries: set.entries,
        hash: sha256,
      }),
      seed: { candidate: candidateOf('live').asSeed, replayId: SEED },
      trigger: 'request',
      requests: [],
      asks: [ask],
      at: NOW,
      by: BY,
    });
  const seen = (shown: number, scored: number) => ({
    tasks: 3,
    shown,
    scored,
    otherShown: 1,
    otherScored: 14,
  });

  const partsOf = (search: Search) => {
    const searched = search.split.searched.map((each) => each.taskId);
    const heldOut = search.split.heldOut.map((each) => each.taskId);
    const pattern = (task: TaskId) => aim.isPatternTask(task);
    const others = searched.filter((each) => !pattern(each));
    const compared = Math.max(
      0,
      MIN_PAIRED_TASKS - searched.filter(pattern).length,
    );

    return {
      pattern: [...searched.filter(pattern), ...heldOut.filter(pattern)],
      compared: others.slice(0, compared),
      control: heldOut.filter((each) => !pattern(each)),
      surplus: others.slice(compared),
    };
  };

  it('replays the pattern’s tasks first, held out or not, then the searched tasks a comparison needs, then the held-out control, then the other searched tasks (DOP-48, R10-37)', () => {
    const search = startedFor();
    const { pattern, compared, control, surplus } = partsOf(search);

    expect(
      search.split.heldOut.some((each) => aim.isPatternTask(each.taskId)),
    ).toBe(true);
    expect(control).not.toEqual([]);
    expect(surplus).not.toEqual([]);
    expect(search.replayOrder).toEqual([
      ...pattern,
      ...compared,
      ...control,
      ...surplus,
    ]);
  });

  it('pairs every held-out control task before a searched task a comparison does not need, so a seed its ceiling stops still reaches the control (R10-37)', () => {
    const search = startedFor();
    const order = search.replayOrder;
    const { control, surplus } = partsOf(search);
    const at = (task: TaskId) => order.findIndex((each) => each.equals(task));

    expect(Math.max(...control.map(at))).toBeLessThan(
      Math.min(...surplus.map(at)),
    );
    expect(
      order
        .slice(0, order.length - surplus.length)
        .filter((each) =>
          search.split.searched.some((one) => one.taskId.equals(each)),
        ),
    ).toHaveLength(MIN_PAIRED_TASKS);
  });

  it('replays its calibration’s scarcer side right after the pattern’s tasks when its seed calibrates, and only its seed (R10-22)', () => {
    const search = startedFor({ calibrates: true });
    const order = search.replayOrder;
    const pattern = order.filter((each) => aim.isPatternTask(each));
    const others = order.filter((each) => !aim.isPatternTask(each));
    const early = others.slice(-2);

    expect(search.firstTasksOf(SEED, early)).toEqual([
      ...pattern,
      ...early,
      ...others.slice(0, -2),
    ]);
    expect(search.firstTasksOf(SEED, [])).toEqual(order);
    expect(search.firstTasksOf(ReplayId.of('replay_other'), early)).toEqual(
      order,
    );
    expect(startedFor().firstTasksOf(SEED, early)).toEqual(order);
  });

  it('still pairs the held-out control before the searched surplus when a calibrating seed is cut, the scarcer side aside (R10-22, R10-37)', () => {
    const search = startedFor({ calibrates: true });
    const { pattern, compared, control, surplus } = partsOf(search);
    const early = surplus.slice(0, 1);
    const first = search.firstTasksOf(SEED, early);
    const isEarly = (task: TaskId) => early.some((each) => each.equals(task));
    const cut = first.slice(
      0,
      pattern.length + early.length + compared.length + control.length,
    );

    expect(early).toHaveLength(1);
    expect(control.every((task) => cut.some((each) => each.equals(task)))).toBe(
      true,
    );
    expect(
      cut.filter((task) => surplus.some((each) => each.equals(task))),
    ).toEqual(surplus.filter(isEarly));
  });

  describe('a search that proposes for a canary', () => {
    const canary = aim.forCanary();
    const proposingForCanary = (calibrates: boolean) =>
      Search.start({
        id: SEARCH_ID,
        calibrates,
        set: set.snapshot,
        agent: AGENT,
        budget: aBudget(),
        objective: 'pattern',
        aim: canary,
        split: HeldOutSplit.drawn({
          searchId: SEARCH_ID,
          entries: canary.splitOf(set.entries),
          hash: sha256,
        }),
        seed: { candidate: candidateOf('live').asSeed, replayId: SEED },
        trigger: 'request',
        requests: [],
        asks: [ask],
        at: NOW,
        by: BY,
      });

    describe('when its seed finds replays do not track live work (R11-P2-61)', () => {
      const LACK = {
        kind: 'sent-back',
        read: 3,
        needed: 5,
        set: null,
      } as const;
      const seedEnded = (aimed: PatternAim) =>
        Search.start({
          id: SEARCH_ID,
          calibrates: true,
          set: set.snapshot,
          agent: AGENT,
          budget: aBudget(),
          objective: 'pattern',
          aim: aimed,
          split: HeldOutSplit.drawn({
            searchId: SEARCH_ID,
            entries: aimed.splitOf(set.entries),
            hash: sha256,
          }),
          seed: { candidate: candidateOf('live').asSeed, replayId: SEED },
          trigger: 'request',
          requests: [],
          asks: [ask],
          at: NOW,
          by: BY,
        }).recordReplayEndState(
          SEED,
          'finished',
          charged(5),
          NOW,
          searchRunIds(),
          false,
          false,
          LACK,
        );

      it('goes on with a low-risk change, which a canary of live work proves instead', () => {
        const search = seedEnded(
          PatternAim.of({
            code: '{"mode":"unused-skill"}',
            shows: 'The skill deploy-runbook is never read',
            gate: 'no',
            proof: 'canary',
            tasks: [],
            runs: [],
            unused: [{ part: 'skill', name: 'deploy-runbook' }],
          }),
        );

        expect(search.current).toBe('searching');
        expect(search.aim?.replaysUntrusted).toBe(true);
        expect(search.calibrationLack).toBeNull();
      });

      it('still stops for a person’s own change, which may be more than a removal', () => {
        const lowRisk = PatternAim.of({
          code: '{"mode":"unused-skill"}',
          shows: 'The skill deploy-runbook is never read',
          gate: 'no',
          proof: 'canary',
          tasks: [],
          runs: [],
          unused: [{ part: 'skill', name: 'deploy-runbook' }],
        }).atQuietStation();
        const fix = SearchRequest.of({
          candidateId: CandidateId.of('candidate_fix'),
          name: CandidateName.searched('fix'),
          requestedBy: UserId.of('user_fixing'),
        });
        const search = Search.start({
          id: SEARCH_ID,
          calibrates: true,
          set: set.snapshot,
          agent: null,
          budget: SearchBudget.agentless({
            ceiling: Money.of(100, 'USD'),
            repeats: null,
          }),
          objective: 'pattern',
          aim: lowRisk,
          split: HeldOutSplit.drawn({
            searchId: SEARCH_ID,
            entries: lowRisk.splitOf(set.entries),
            hash: sha256,
          }),
          seed: { candidate: candidateOf('live').asSeed, replayId: SEED },
          trigger: 'request',
          requests: [fix],
          at: NOW,
          by: BY,
        }).recordReplayEndState(
          SEED,
          'finished',
          charged(5),
          NOW,
          searchRunIds(),
          false,
          false,
          LACK,
        );

        expect(search.current).toBe('stopped');
        expect(search.stopReason).toBe('replay-uncalibrated');
        expect(search.aim?.replaysUntrusted).toBe(false);
      });

      it('still stops for any other change', () => {
        const search = seedEnded(canary);

        expect(search.current).toBe('stopped');
        expect(search.stopReason).toBe('replay-uncalibrated');
        expect(search.aim?.replaysUntrusted).toBe(false);
      });
    });

    it('calibrates the station in its seed, which replays the whole set as a baseline (R10-33)', () => {
      const search = proposingForCanary(true);

      expect(search.plannedReplay(SEED, null)).toMatchObject({
        calibration: true,
        baseline: true,
        runSubset: null,
      });
      expect(search.isCalibrating).toBe(true);
    });

    it('replays only the runs it split, as no baseline, when the station needs no calibration', () => {
      const search = proposingForCanary(false);
      const terms = search.plannedReplay(SEED, null);

      expect(terms).toMatchObject({ calibration: false, baseline: false });
      expect(terms?.runSubset).toEqual([
        ...search.split.searchedRuns,
        ...search.split.heldOutRuns,
      ]);
      expect(search.isCalibrating).toBe(false);
    });

    it('replays its calibration’s order first in its seed, the pattern’s tasks on that side after the split’s (R10-22, R10-33)', () => {
      const search = proposingForCanary(true);
      const order = search.replayOrder;
      const early = order.slice(-2);
      const patternTask = aim.tasks[0];

      expect(order.some((each) => aim.isPatternTask(each))).toBe(false);
      expect(search.firstTasksOf(SEED, [...early, patternTask])).toEqual([
        ...early,
        patternTask,
        ...order.slice(0, -2),
      ]);
    });
  });

  it('compares on the pattern when, and only when, it aims at one', () => {
    expect(startedFor().objective).toBe('pattern');
    expect(() => startedFor({ aim: null })).toThrow(InvalidSearchError);
    expect(() => startedFor({ objective: 'success' })).toThrow(
      InvalidSearchError,
    );
  });

  it('waits after its seed until the seed’s replays show whether they reproduce the pattern', () => {
    const runIds = searchRunIds();
    const seeded = searching(startedFor(), runIds);

    expect(seeded.current).toBe('seeding');
    expect(seeded.awaitsReproduction).toBe(true);
    expect(seeded.wantedIteration).toBeNull();

    const going = seeded.reproduced(seen(4, 6), later(1), runIds);

    expect(going.current).toBe('searching');
    expect(going.wantedIteration?.kind).toBe('propose');
    expect(going.aim?.failureKind).toBe('task-bound');
    expect(going.awaitsReproduction).toBe(false);
    expect(going.reproduced(seen(0, 6), later(2), runIds)).toBe(going);
  });

  it('ends as not provable by replay when the seed shows the pattern in fewer than half its replays of the pattern’s tasks', () => {
    const runIds = searchRunIds();
    const ended = searching(startedFor(), runIds).reproduced(
      seen(1, 6),
      later(1),
      runIds,
    );

    expect(ended.current).toBe('stopped');
    expect(ended.stopReason).toBe('not-replay-provable');
    expect(ended.aim?.failureKind).toBe('rate');
    expect(ended.aim?.reproduction).toEqual(seen(1, 6));
  });

  it('tells from the pattern’s tasks before its seed ends: goes on seeding when they reproduce it, stops the seed when they do not (DOP-10)', () => {
    const runIds = searchRunIds();
    const seeding = startedFor();

    const bound = seeding.reproduced(seen(4, 6), later(1), runIds);

    expect(bound.current).toBe('seeding');
    expect(bound.aim?.failureKind).toBe('task-bound');
    expect(bound.wantsReproduction).toBe(false);
    expect(searching(bound, runIds).current).toBe('searching');

    const rate = seeding.reproduced(seen(1, 6), later(1), runIds);

    expect(rate.stopReason).toBe('not-replay-provable');
    expect(rate.pullEvents()).toContainEqual(
      expect.objectContaining({
        kind: 'search.ended',
        stopping: [SEED],
      }),
    );
  });

  it('lets a calibrating seed run to its end when its pattern tasks cut the search short, so the station’s reading is not paid for again', () => {
    const runIds = searchRunIds();
    const calibrating = startedFor({ calibrates: true });

    for (const ended of [
      calibrating.reproduced(seen(1, 6), later(1), runIds),
      calibrating.reproduced(
        { tasks: 0, shown: 0, scored: 0, otherShown: 0, otherScored: 35 },
        later(1),
        runIds,
      ),
    ]) {
      expect(ended.pullEvents()).toContainEqual(
        expect.objectContaining({ kind: 'search.ended', stopping: [] }),
      );
      expect(ended.keepsReplay(SEED)).toBe(true);
      expect(ended.replayConcurrency).toBe(calibrating.concurrency);
      expect(ended.held.amount).toBeGreaterThan(0);

      const measured = ended.recordReplayEndState(
        SEED,
        'finished',
        charged(1),
        later(2),
        runIds,
        false,
      );

      expect(measured.keepsReplay(SEED)).toBe(false);
      // Once it ended, the month counts what it spent instead of its share, never both.
      expect(measured.held.amount).toBe(0);
      expect(measured.spent.amount).toBeCloseTo(ended.spent.amount + 1);
    }

    const turnedOff = calibrating.turnOff(later(1));

    expect(turnedOff.keepsReplay(SEED)).toBe(false);
    expect(turnedOff.replayConcurrency).toBe(0);
    expect(turnedOff.held.amount).toBe(0);
    expect(turnedOff.pullEvents()).toContainEqual(
      expect.objectContaining({ kind: 'search.ended', stopping: [SEED] }),
    );
  });

  it('stops as unmeasured, not as not provable, when none of the pattern’s tasks could be scored (DOP-10)', () => {
    const runIds = searchRunIds();
    const ended = startedFor().reproduced(
      { tasks: 0, shown: 0, scored: 0, otherShown: 0, otherScored: 35 },
      later(1),
      runIds,
    );

    expect(ended.stopReason).toBe('pattern-unmeasured');
    expect(ended.aim?.failureKind).toBe('unmeasured');
  });

  it('stops as unmeasured, not as not provable, when most of the seed’s runs of the pattern’s tasks never started their agent (R9)', () => {
    const runIds = searchRunIds();
    const ended = startedFor().reproduced(
      { ...seen(0, 3), tasks: 1, scored: 1, unstarted: 5 },
      later(1),
      runIds,
    );

    expect(ended.stopReason).toBe('pattern-unmeasured');
    expect(ended.aim?.failureKind).toBe('unmeasured');
    expect(
      startedFor().reproduced({ ...seen(0, 3), unstarted: 3 }, later(1), runIds)
        .stopReason,
    ).toBe('not-replay-provable');
  });

  it('tests a person’s own fix on the pattern’s tasks with no agent, gated on the evidence tasks it holds out rather than on new ones (R7-5)', () => {
    const runIds = searchRunIds();
    const fix = SearchRequest.of({
      candidateId: CandidateId.of('candidate_fix'),
      name: CandidateName.searched('fix'),
      requestedBy: UserId.of('user_fixing'),
    });
    const personAim = aim.atQuietStation();
    const started = Search.start({
      id: SEARCH_ID,
      calibrates: false,
      set: set.snapshot,
      agent: null,
      budget: SearchBudget.agentless({
        ceiling: Money.of(100, 'USD'),
        repeats: null,
      }),
      objective: 'pattern',
      aim: personAim,
      split: HeldOutSplit.drawn({
        searchId: SEARCH_ID,
        entries: set.entries,
        hash: sha256,
        excluding: gatedTasksOf(personAim, set.entries),
      }),
      seed: { candidate: candidateOf('live').asSeed, replayId: SEED },
      trigger: 'request',
      requests: [fix],
      at: NOW,
      by: BY,
    });

    expect(started.gate).toBeNull();
    expect(started.aim?.quiet).toBe(true);

    const going = searching(started, runIds).reproduced(
      seen(4, 6),
      later(1),
      runIds,
    );

    expect(going.stopReason).toBeNull();
    expect(going.wantedIteration?.kind).toBe('request');
    expect(going.takesRequests).toBe(false);
  });

  it('answers only its own ask: it takes no other ask or requested candidate', () => {
    const runIds = searchRunIds();
    const going = searching(startedFor(), runIds).reproduced(
      seen(4, 6),
      later(1),
      runIds,
    );

    expect(going.takesAsks).toBe(false);
    expect(going.takesRequests).toBe(false);
  });

  it('holds out the candidates whose searched replays cut the pattern, the most first', () => {
    const runIds = searchRunIds();
    const reproduced = searching(
      startedFor({ budget: aBudget({ iterations: 1 }) }),
      runIds,
    ).reproduced(seen(4, 6), later(1), runIds);
    const holding = iterated(reproduced, 1, ['one', 'two'], runIds);
    const scoredAs = (name: string, seed = false) => ({
      candidateId: CandidateId.of(seed ? 'live' : `candidate_${name}`),
      searchedGain: null,
      heldOutGain: null,
      searchedPairs: null,
      heldOutPairs: null,
      searchedSignificance: null,
      heldOutSignificance: null,
      regressions: regressionsOf(0, 0),
      replayId: seed ? SEED : ReplayId.of(`replay_${name}`),
      heldOutReplayId: null,
      seed,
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
      spent: usd(1),
    });

    expect(holding.current).toBe('holding-out');

    const held = holding.heldOutFrom(
      {
        seed: {
          ...scoredAs('live', true),
          candidateId: holding.seed.candidateId,
        },
        candidates: [scoredAs('one'), scoredAs('two')],
      },
      () => ReplayId.of('held_out_1'),
      later(2),
      new Map([
        ['candidate_one', { tasks: 3, seedRecurs: 3, candidateRecurs: 3 }],
        ['candidate_two', { tasks: 3, seedRecurs: 3, candidateRecurs: 0 }],
      ]),
    );

    expect(held.heldOut.map((each) => each.candidateId.value)).toEqual([
      'candidate_two',
    ]);
  });

  it('keeps its aim when stored, and refuses a stored pattern search without one', () => {
    const search = startedFor();
    const state = {
      id: search.id,
      station: search.station,
      setId: search.setId,
      agent: search.agent,
      budget: search.budget,
      objective: search.objective,
      aim: search.aim,
      split: search.split,
      calibrates: false,
      seed: search.seed,
      iterations: [],
      stage: { kind: 'seeding' as const, requests: [] },
      asks: search.asks,
      trigger: 'request' as const,
      startedAt: NOW,
      version: 1,
      judgeSpends: [],
    };

    expect(Search.rehydrate(state).aim).toBe(search.aim);
    expect(() => Search.rehydrate({ ...state, aim: null })).toThrow(
      InconsistentStateError,
    );
  });
});

describe('a pattern search that gates on new tasks', () => {
  const set = aSet(10);
  const ask = SearchAsk.of({
    id: CandidateId.of('ask_pattern'),
    name: CandidateName.searched('pattern-a'),
    hypothesis: Hypothesis.of('The runs call bash, which the harness lacks.'),
    requestedBy: null,
    from: 1,
  });
  const aim = PatternAim.of({
    code: '{"mode":"failing-tool-call","failure":"f"}',
    shows: 'The run calls bash, and the call fails',
    gate: 'yes',
    tasks: set.entries.slice(0, 3).map((each) => each.taskId),
    runs: [],
  });
  const splitOf = (excluding = aim.tasks) =>
    HeldOutSplit.drawn({
      searchId: SEARCH_ID,
      entries: set.entries,
      hash: sha256,
      excluding,
    });
  const started = (split = splitOf()) =>
    Search.start({
      id: SEARCH_ID,
      calibrates: false,
      set: set.snapshot,
      agent: AGENT,
      budget: aBudget({ iterations: 1 }),
      objective: 'pattern',
      aim,
      gate: { needed: 3, waitDays: 21 },
      split,
      seed: { candidate: candidateOf('live').asSeed, replayId: SEED },
      trigger: 'request',
      requests: [],
      asks: [ask],
      at: NOW,
      by: BY,
    });
  const scoredAs = (name: string, seed = false) => ({
    candidateId: CandidateId.of(seed ? 'live' : `candidate_${name}`),
    searchedGain: null,
    heldOutGain: null,
    searchedPairs: null,
    heldOutPairs: null,
    searchedSignificance: null,
    heldOutSignificance: null,
    regressions: regressionsOf(0, 0),
    replayId: seed ? SEED : ReplayId.of(`replay_${name}`),
    heldOutReplayId: null,
    seed,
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
    spent: usd(1),
  });
  const gateTask = (number: number) => ({
    taskId: TaskId.of(`task_new_${number}`),
    runId: RunId.of(`run_new_${number}`),
    at: later(DAY + number),
  });
  const heldOut = ReplayId.of('held_out_1');

  // Searched, screened and held out: the candidate that cut the pattern on the searched tasks waits for new ones.
  const waiting = (): Search => {
    const runIds = searchRunIds();
    const reproduced = searching(started(), runIds).reproduced(
      { tasks: 3, shown: 4, scored: 6, otherShown: 1, otherScored: 14 },
      later(1),
      runIds,
    );
    const held = iterated(reproduced, 1, ['one'], runIds).heldOutFrom(
      {
        seed: {
          ...scoredAs('live', true),
          candidateId: reproduced.seed.candidateId,
        },
        candidates: [scoredAs('one')],
      },
      () => heldOut,
      later(2),
      new Map([
        ['candidate_one', { tasks: 3, seedRecurs: 3, candidateRecurs: 0 }],
      ]),
    );

    return held.recordReplayEndState(
      heldOut,
      'finished',
      charged(1),
      later(3),
      runIds,
      true,
    );
  };

  it('holds out none of the pattern’s tasks, so the proposers may see them all', () => {
    expect(() =>
      started(
        HeldOutSplit.drawn({
          searchId: SEARCH_ID,
          entries: set.entries,
          hash: sha256,
          excluding: set.entries.slice(3).map((each) => each.taskId),
        }),
      ),
    ).toThrow(InvalidSearchError);
  });

  it('holds out the pattern’s own tasks when it is on nearly every task of the set, as too few others are left (R11-P1-77)', () => {
    const pervasive = PatternAim.of({
      code: aim.code,
      shows: aim.shows,
      gate: 'yes',
      tasks: set.entries.slice(0, 9).map((each) => each.taskId),
      runs: [],
    });
    const split = HeldOutSplit.drawn({
      searchId: SEARCH_ID,
      entries: set.entries,
      hash: sha256,
      excluding: gatedTasksOf(pervasive, set.entries),
    });
    const search = Search.start({
      id: SEARCH_ID,
      calibrates: false,
      set: set.snapshot,
      agent: AGENT,
      budget: aBudget({ iterations: 1 }),
      objective: 'pattern',
      aim: pervasive,
      gate: { needed: 3, waitDays: 21 },
      split,
      seed: { candidate: candidateOf('live').asSeed, replayId: SEED },
      trigger: 'request',
      requests: [],
      asks: [ask],
      at: NOW,
      by: BY,
    });

    expect(
      search.split.heldOut.some((each) => pervasive.isPatternTask(each.taskId)),
    ).toBe(true);
  });

  it('gates a station-wide pattern on its held-out tasks: it drops its gate for new tasks and finishes after holding out (DOP-52)', () => {
    const runIds = searchRunIds();
    const wide = searching(started(), runIds).reproduced(
      {
        tasks: 3,
        shown: 6,
        scored: 6,
        otherShown: 15,
        otherScored: 15,
        otherTasks: 5,
      },
      later(1),
      runIds,
    );

    expect(wide.aim?.failureKind).toBe('station-wide');
    expect(wide.current).toBe('searching');
    expect(wide.gate).toBeNull();

    const held = iterated(wide, 1, ['one'], runIds).heldOutFrom(
      {
        seed: { ...scoredAs('live', true), candidateId: wide.seed.candidateId },
        candidates: [scoredAs('one')],
      },
      () => heldOut,
      later(2),
      new Map([
        ['candidate_one', { tasks: 3, seedRecurs: 3, candidateRecurs: 0 }],
      ]),
    );
    const finished = held.recordReplayEndState(
      heldOut,
      'finished',
      charged(1),
      later(3),
      runIds,
      true,
    );

    expect(finished.current).toBe('finished');
    expect(finished.waitsForGateTasks).toBe(false);
    expect(finished.held.amount).toBe(0);
  });

  it('waits for the whole seed before it calls a recurring pattern task-bound, as the other tasks may show it station-wide; a pattern that does not recur stops early (DOP-52)', () => {
    const runIds = searchRunIds();
    const seeding = started();
    const partly = seeding.reproduced(
      { tasks: 3, shown: 6, scored: 6, otherShown: 0, otherScored: 0 },
      later(1),
      runIds,
      false,
    );

    expect(partly).toBe(seeding);
    expect(partly.wantsReproduction).toBe(true);
    expect(
      seeding.reproduced(
        { tasks: 3, shown: 1, scored: 6, otherShown: 0, otherScored: 0 },
        later(1),
        runIds,
        false,
      ).stopReason,
    ).toBe('not-replay-provable');
  });

  describe('at a quiet station, where too few new tasks come in time (DOP-59)', () => {
    const quiet = aim.atQuietStation();
    const quietly = (budget = aBudget({ iterations: 3 })) =>
      Search.start({
        id: SEARCH_ID,
        calibrates: false,
        set: set.snapshot,
        agent: AGENT,
        budget,
        objective: 'pattern',
        aim: quiet,
        split: splitOf(gatedTasksOf(quiet, set.entries)),
        seed: { candidate: candidateOf('live').asSeed, replayId: SEED },
        trigger: 'request',
        requests: [],
        asks: [ask],
        at: NOW,
        by: BY,
      });
    const WIDE = {
      tasks: 2,
      shown: 6,
      scored: 6,
      otherShown: 10,
      otherScored: 10,
      otherTasks: 5,
    };

    it('replays the pattern’s tasks in its seed and holds out none of the first two, gating on no new tasks', () => {
      const search = quietly();

      expect(search.gate).toBeNull();
      expect(search.spendPool).toBe('search');
      expect(search.plannedReplay(SEED, null)?.runSubset).toBeNull();
      expect(
        search.split.heldOut.some((each) =>
          quiet.tasks.slice(0, 2).some((task) => task.equals(each.taskId)),
        ),
      ).toBe(false);
    });

    it('proves the fix of a station-wide pattern on its held-out tasks, as a replay search', () => {
      const runIds = searchRunIds();
      const wide = searching(quietly(), runIds).reproduced(
        WIDE,
        later(1),
        runIds,
      );

      expect(wide.aim?.failureKind).toBe('station-wide');
      expect(wide.aim?.provesOnCanary).toBe(false);
      expect(wide.current).toBe('searching');
      expect(wide.gate).toBeNull();
      expect(wide.goesToCanary).toBe(false);
    });

    it('goes on as a proposal for a canary on the same seed when the seed finds it a rate failure, spending as the replay search it started as and proposing once', () => {
      const runIds = searchRunIds();
      const rate = searching(quietly(), runIds).reproduced(
        { ...WIDE, shown: 1, otherShown: 0 },
        later(1),
        runIds,
      );

      expect(rate.aim).toMatchObject({ proof: 'canary', quiet: true });
      expect(rate.aim?.failureKind).toBe('rate');
      expect(rate.current).toBe('searching');
      expect(rate.goesToCanary).toBe(true);
      expect(rate.spendPool).toBe('search');
      expect(rate.awaitsReproduction).toBe(false);
      expect(iterated(rate, 1, ['one'], runIds).current).toBe('holding-out');
    });

    it('decides a rate failure before its seed ends, and searches once the seed did', () => {
      const runIds = searchRunIds();
      const rate = quietly().reproduced(
        { ...WIDE, shown: 0, otherShown: 0, otherScored: 0, otherTasks: 0 },
        later(1),
        runIds,
        false,
      );

      expect(rate.aim?.provesOnCanary).toBe(true);
      expect(rate.current).toBe('seeding');
      expect(rate.plannedReplay(SEED, null)?.runSubset).toBeNull();
      expect(searching(rate, runIds).current).toBe('searching');
    });

    it('sends a task-bound pattern to a canary when none of its tasks were held out to gate a fix on', () => {
      const runIds = searchRunIds();
      const search = quietly();
      const heldOwn = search.split.heldOut.filter((each) =>
        quiet.isPatternTask(each.taskId),
      );
      const bound = searching(search, runIds).reproduced(
        { ...WIDE, otherShown: 0 },
        later(1),
        runIds,
      );

      expect(bound.aim?.failureKind).toBe('task-bound');
      expect(bound.aim?.provesOnCanary).toBe(heldOwn.length < 2);
    });
  });

  it('freezes its evidence once a candidate passed the screen, and waits after holding out, holding no station and spending nothing', () => {
    const search = waiting();

    expect(search.current).toBe('waiting');
    expect(search.isActive).toBe(true);
    expect(search.holdsStation).toBe(false);
    expect(search.endedAt).toBeNull();
    expect(search.unendedReplays).toEqual([]);
    expect(search.gate?.from).toEqual(later(2));
    expect(search.gate?.until).toEqual(new Date(later(2).getTime() + 21 * DAY));
    expect(search.gate?.missing).toBe(3);
  });

  it('records each new task once, and replays the seed and its candidate twice on them once it has enough', () => {
    const ids = ['gate_seed', 'gate_one'];
    const found = waiting()
      .gateTasksFound([gateTask(1), gateTask(2)])
      .gateTasksFound([gateTask(2)]);

    expect(found.gate?.missing).toBe(1);
    expect(() =>
      found.gatedOn(found.gate?.tasks ?? [], () => SEED, later(DAY)),
    ).toThrow(InvalidSearchError);

    const tasks = [gateTask(1), gateTask(2), gateTask(3)];
    const gating = found
      .gateTasksFound([gateTask(3)])
      .gatedOn(tasks, () => ReplayId.of(ids.shift() ?? 'none'), later(DAY));

    expect(gating.current).toBe('holding-out');
    expect(gating.holdsStation).toBe(true);
    expect(gating.unendedReplays.map((each) => each.value)).toEqual([
      'gate_seed',
      'gate_one',
    ]);
    expect(gating.plannedReplay(ReplayId.of('gate_one'), null)).toMatchObject({
      candidateId: CandidateId.of('candidate_one'),
      repeats: 2,
      runSubset: tasks.map((each) => each.runId),
      pairwiseReferenceId: ReplayId.of('gate_seed'),
    });
    expect(gating.plannedReplay(ReplayId.of('gate_seed'), null)).toMatchObject({
      candidateId: gating.seed.candidateId,
      baseline: false,
      repeats: 2,
      pairwiseReferenceId: null,
    });

    const runIds = searchRunIds();
    const ended = ['gate_seed', 'gate_one'].reduce(
      (built, id) =>
        built.recordReplayEndState(
          ReplayId.of(id),
          'finished',
          charged(1),
          later(2 * DAY),
          runIds,
          true,
        ),
      gating,
    );

    expect(ended.current).toBe('finished');
    expect(ended.awaitsPick).toBe(true);
    expect(ended.gateShort).toBe(false);
    expect(ended.gate?.hasReplayed).toBe(true);
  });

  it('replays the seed on its first tasks while the rest come, and gates on those alone against it once it showed the pattern on every repeat (DOP-24)', () => {
    const tasks = [1, 2].map(gateTask);
    const found = waiting().gateTasksFound(tasks);

    expect(found.gateProbeTasks).toEqual(tasks);

    const probing = found.gateProbed(tasks, ReplayId.of('gate_probe'));

    expect(probing.current).toBe('waiting');
    expect(probing.gateProbeTasks).toBeNull();
    expect(probing.unendedReplays.map((each) => each.value)).toEqual([
      'gate_probe',
    ]);
    expect(
      probing.plannedReplay(ReplayId.of('gate_probe'), null),
    ).toMatchObject({
      candidateId: probing.seed.candidateId,
      baseline: false,
      repeats: 2,
      runSubset: tasks.map((each) => each.runId),
      pairwiseReferenceId: null,
    });
    // Its wait does not end while the probe runs.
    expect(probing.gateTimedOut(later(30 * DAY))).toBe(probing);
    expect(() => probing.gateProbeRead(true)).toThrow(InvalidSearchError);

    const runIds = searchRunIds();
    const probed = probing.recordReplayEndState(
      ReplayId.of('gate_probe'),
      'finished',
      charged(1),
      later(DAY),
      runIds,
      true,
    );

    expect(probed.current).toBe('waiting');
    expect(probed.gate?.probeUnread).toBe(true);

    const everyRepeat = probed.gateProbeRead(true);

    expect(everyRepeat.gate?.needed).toBe(2);
    expect(everyRepeat.gate?.signNeeded).toBe(3);
    expect(everyRepeat.gate?.hasEnough).toBe(true);
    expect(everyRepeat.gate?.bar).toEqual({
      kind: 'every-repeat',
      tasks: 2,
      instead: 3,
      repeats: 2,
    });

    everyRepeat.pullEvents();
    const gating = everyRepeat.gatedOn(
      tasks,
      () => ReplayId.of('gate_one'),
      later(DAY),
    );

    expect(gating.current).toBe('holding-out');
    expect(gating.gate?.seed?.replayId).toEqual(ReplayId.of('gate_probe'));
    expect(gating.unendedReplays.map((each) => each.value)).toEqual([
      'gate_one',
    ]);
    expect(gating.plannedReplay(ReplayId.of('gate_one'), null)).toMatchObject({
      repeats: 2,
      runSubset: tasks.map((each) => each.runId),
      pairwiseReferenceId: ReplayId.of('gate_probe'),
    });
    expect(gating.pullEvents()).toContainEqual(
      expect.objectContaining({ replayIds: [ReplayId.of('gate_one')] }),
    );

    const ended = gating.recordReplayEndState(
      ReplayId.of('gate_one'),
      'finished',
      charged(1),
      later(2 * DAY),
      runIds,
      true,
    );

    expect(ended.current).toBe('finished');
    expect(ended.awaitsPick).toBe(true);
    expect(ended.gate?.spentTasks).toEqual(tasks);
  });

  it('replays a fresh seed on the smaller bar when the set no longer holds a probed run (DOP-24)', () => {
    const tasks = [1, 2].map(gateTask);
    const ids = ['gate_seed', 'gate_one'];
    const gating = waiting()
      .gateTasksFound(tasks)
      .gateProbed(tasks, ReplayId.of('gate_probe'))
      .recordReplayEndState(
        ReplayId.of('gate_probe'),
        'finished',
        charged(1),
        later(DAY),
        searchRunIds(),
        true,
      )
      .gateProbeRead(true)
      .gatedOn(
        [tasks[0] ?? gateTask(1), { ...gateTask(2), runId: RunId.of('newer') }],
        () => ReplayId.of(ids.shift() ?? 'none'),
        later(DAY),
      );

    expect(gating.gate?.seed?.replayId).toEqual(ReplayId.of('gate_seed'));
    expect(gating.gate?.tasks.map((each) => each.runId.value)).toEqual([
      'run_new_1',
      'newer',
    ]);
    expect(gating.gate?.bar.kind).toBe('every-repeat');
  });

  it('keeps waiting for all its tasks when a repeat of the probe was clean, and replays a fresh seed on them (DOP-24)', () => {
    const tasks = [1, 2].map(gateTask);
    const runIds = searchRunIds();
    const clean = waiting()
      .gateTasksFound(tasks)
      .gateProbed(tasks, ReplayId.of('gate_probe'))
      .recordReplayEndState(
        ReplayId.of('gate_probe'),
        'finished',
        charged(1),
        later(DAY),
        runIds,
        true,
      )
      .gateProbeRead(false);

    expect(clean.gate?.needed).toBe(3);
    expect(clean.gate?.missing).toBe(1);
    expect(clean.gateProbeTasks).toBeNull();
    expect(clean.gate?.bar).toEqual({ kind: 'sign', tasks: 3, probed: 2 });

    const all = [1, 2, 3].map(gateTask);
    const ids = ['gate_seed', 'gate_one'];
    const gating = clean
      .gateTasksFound([gateTask(3)])
      .gatedOn(all, () => ReplayId.of(ids.shift() ?? 'none'), later(2 * DAY));

    expect(gating.gate?.seed?.replayId).toEqual(ReplayId.of('gate_seed'));
    expect(gating.gate?.tasks).toEqual(all);
    expect(gating.unendedReplays.map((each) => each.value)).toEqual([
      'gate_seed',
      'gate_one',
    ]);
    expect(gating.gate?.allReplays.map((each) => each.replayId.value)).toEqual([
      'gate_probe',
      'gate_seed',
      'gate_one',
    ]);
  });

  it('ends short of tasks once the wait runs out after a probe with a clean repeat (DOP-24)', () => {
    const tasks = [1, 2].map(gateTask);
    const clean = waiting()
      .gateTasksFound(tasks)
      .gateProbed(tasks, ReplayId.of('gate_probe'))
      .recordReplayEndState(
        ReplayId.of('gate_probe'),
        'finished',
        charged(1),
        later(DAY),
        searchRunIds(),
        true,
      )
      .gateProbeRead(false);
    const ended = clean.gateTimedOut(later(30 * DAY));

    expect(ended.current).toBe('finished');
    expect(ended.gateShort).toBe(true);
    expect(ended.gate?.spentTasks).toEqual([]);
  });

  it('runs no replay once stopped, though its gate still waited for tasks or replayed them', () => {
    const ids = ['gate_seed', 'gate_one'];
    const tasks = [1, 2, 3].map(gateTask);
    const waited = waiting().gateTasksFound(tasks.slice(0, 2));
    const probed = waited.gateProbed(
      tasks.slice(0, 2),
      ReplayId.of('gate_probe'),
    );
    const replaying = waiting()
      .gateTasksFound(tasks)
      .gatedOn(tasks, () => ReplayId.of(ids.shift() ?? 'none'), later(DAY));

    expect(probed.current).toBe('waiting');
    expect(replaying.current).toBe('holding-out');
    for (const each of [waited, probed, replaying]) {
      expect(each.runsReplays).toBe(true);
      expect(each.turnOff(later(5)).runsReplays).toBe(false);
    }
  });

  it('does not end its wait while its probe is still to be read, as it may need no more tasks', () => {
    const tasks = [1, 2].map(gateTask);
    const unread = waiting()
      .gateTasksFound(tasks)
      .gateProbed(tasks, ReplayId.of('gate_probe'))
      .recordReplayEndState(
        ReplayId.of('gate_probe'),
        'finished',
        charged(1),
        later(DAY),
        searchRunIds(),
        true,
      );

    expect(unread.gateTimedOut(later(30 * DAY))).toBe(unread);
    expect(
      unread.gateProbeRead(false).gateTimedOut(later(30 * DAY)).current,
    ).toBe('finished');
  });

  it('probes only fewer tasks than the sign test needs, and only once', () => {
    const tasks = [1, 2].map(gateTask);

    expect(waiting().gateTasksFound([gateTask(1)]).gateProbeTasks).toBeNull();
    expect(
      waiting().gateTasksFound([1, 2, 3].map(gateTask)).gateProbeTasks,
    ).toBeNull();
    expect(() =>
      waiting()
        .gateTasksFound([1, 2, 3].map(gateTask))
        .gateProbed([1, 2, 3].map(gateTask), ReplayId.of('gate_probe')),
    ).toThrow(InvalidSearchError);
    expect(() =>
      waiting()
        .gateTasksFound(tasks)
        .gateProbed(tasks, ReplayId.of('gate_probe'))
        .gateProbed(tasks, ReplayId.of('gate_probe_2')),
    ).toThrow(InvalidSearchError);
  });

  it('probes a reopened gate too, on money of its own (DOP-24)', () => {
    const tasks = [1, 2, 3].map(gateTask);
    const runIds = searchRunIds();
    const ids = ['gate_seed', 'gate_one'];
    const ended = ['gate_seed', 'gate_one'].reduce(
      (built, id) =>
        built.recordReplayEndState(
          ReplayId.of(id),
          'finished',
          charged(1),
          later(2 * DAY),
          runIds,
          true,
        ),
      waiting()
        .gateTasksFound(tasks)
        .gatedOn(tasks, () => ReplayId.of(ids.shift() ?? 'none'), later(DAY)),
    );
    const reopened = ended.gateReopened(
      { needed: 3, waitDays: 21 },
      [CandidateId.of('candidate_one')],
      later(3 * DAY),
    );
    const fresh = [4, 5].map(gateTask);
    const probed = reopened
      .gateTasksFound(fresh)
      .gateProbed(fresh, ReplayId.of('again_probe'))
      .recordReplayEndState(
        ReplayId.of('again_probe'),
        'finished',
        charged(1),
        later(4 * DAY),
        runIds,
        true,
      );

    expect(probed.awaitsPick).toBe(false);

    const gating = probed
      .gateProbeRead(true)
      .gatedOn(fresh, () => ReplayId.of('again_one'), later(4 * DAY));
    const settled = gating.recordReplayEndState(
      ReplayId.of('again_one'),
      'finished',
      charged(1),
      later(5 * DAY),
      runIds,
      true,
    );

    expect(settled.awaitsPick).toBe(true);
    expect(settled.spentBeyondCeiling.amount).toBe(2);
  });

  it('ends for its pick once the wait runs out with too few tasks', () => {
    const search = waiting().gateTasksFound([gateTask(1)]);

    expect(search.gateTimedOut(later(20 * DAY))).toBe(search);

    const ended = search.gateTimedOut(later(22 * DAY));

    expect(ended.current).toBe('finished');
    expect(ended.awaitsPick).toBe(true);
    expect(ended.gateShort).toBe(true);
  });

  it('waits on past its time once it has enough tasks, for its station to be free, and replays only as many as it needs', () => {
    const tasks = [1, 2, 3, 4].map(gateTask);
    const enough = waiting().gateTasksFound(tasks);

    expect(enough.gateTimedOut(later(30 * DAY))).toBe(enough);
    expect(enough.held.amount).toBeGreaterThan(0);

    const ids = ['gate_seed', 'gate_one'];
    const gating = enough.gatedOn(
      tasks,
      () => ReplayId.of(ids.shift() ?? 'none'),
      later(30 * DAY),
    );

    expect(gating.gate?.tasks).toHaveLength(3);
    expect(gating.held.amount).toBe(0);
  });

  it('ends once its wait ran out when too few of its tasks can still be replayed, and keeps nothing of the month', () => {
    const tasks = [1, 2, 3].map(gateTask);
    const enough = waiting().gateTasksFound(tasks);
    const replayable = tasks.slice(0, 2);

    expect(enough.gateTimedOut(later(20 * DAY), replayable)).toBe(enough);
    expect(enough.gateTimedOut(later(22 * DAY), tasks)).toBe(enough);

    const ended = enough.gateTimedOut(later(22 * DAY), replayable);

    expect(ended.current).toBe('finished');
    expect(ended.gateShort).toBe(true);
    expect(ended.gate?.tasks).toEqual(replayable);
    expect(ended.held.amount).toBe(0);
  });

  it('reopens its gate once after it finished, when its tasks could not decide gate (a), and picks once the kept candidate replayed on new tasks (DOP-13)', () => {
    const tasks = [1, 2, 3].map(gateTask);
    const runIds = searchRunIds();
    const ended = ['gate_seed', 'gate_one'].reduce(
      (built, id) =>
        built.recordReplayEndState(
          ReplayId.of(id),
          'finished',
          charged(1),
          later(2 * DAY),
          runIds,
          true,
        ),
      (() => {
        const ids = ['gate_seed', 'gate_one'];

        return waiting()
          .gateTasksFound(tasks)
          .gatedOn(tasks, () => ReplayId.of(ids.shift() ?? 'none'), later(DAY));
      })(),
    );
    const keep = [CandidateId.of('candidate_one')];

    expect(ended.awaitsPick).toBe(true);
    expect(() =>
      ended
        .picked({ outcome: 'declined', reason: 'catastrophic-loss' })
        .gateReopened({ needed: 3, waitDays: 21 }, keep, later(3 * DAY)),
    ).toThrow(InvalidSearchError);

    const reopened = ended.gateReopened(
      { needed: 3, waitDays: 21 },
      keep,
      later(3 * DAY),
    );

    expect(reopened.current).toBe('finished');
    expect(reopened.awaitsPick).toBe(false);
    expect(reopened.waitsForGateTasks).toBe(true);
    expect(reopened.holdsStation).toBe(false);
    expect(reopened.gate?.isReopened).toBe(true);

    const fresh = [4, 5, 6].map(gateTask);
    const ids = ['again_seed', 'again_one'];
    const replaying = reopened
      .gateTasksFound(fresh)
      .gatedOn(fresh, () => ReplayId.of(ids.shift() ?? 'none'), later(4 * DAY));

    expect(replaying.runsReplays).toBe(true);
    expect(replaying.unendedReplays.map((each) => each.value)).toEqual([
      'again_seed',
      'again_one',
    ]);
    expect(replaying.awaitsPick).toBe(false);

    replaying.pullEvents();
    const settled = ['again_seed', 'again_one'].reduce(
      (built, id) =>
        built.recordReplayEndState(
          ReplayId.of(id),
          'finished',
          charged(1),
          later(5 * DAY),
          runIds,
          true,
        ),
      replaying,
    );

    expect(settled.awaitsPick).toBe(true);
    expect(ended.spentBeyondCeiling.amount).toBe(0);
    expect(settled.spentBeyondCeiling.amount).toBe(2);
    expect(settled.spent.amount - ended.spent.amount).toBe(2);
    expect(settled.pullEvents().map((each) => each.kind)).toContain(
      'search.gate-settled',
    );
    expect(() =>
      settled.gateReopened({ needed: 3, waitDays: 21 }, keep, later(6 * DAY)),
    ).toThrow(InvalidSearchError);
  });

  it('picks, short of tasks, once a reopened gate’s wait runs out', () => {
    const ended = waiting()
      .gateTasksFound([1, 2].map(gateTask))
      .gateTimedOut(later(30 * DAY));
    const reopened = ended
      .picked({ outcome: 'declined', reason: 'inconclusive', compared: 2 })
      .gateReopened(
        { needed: 3, waitDays: 21 },
        [CandidateId.of('candidate_one')],
        later(31 * DAY),
      );

    reopened.pullEvents();
    const closed = reopened.gateTimedOut(later(60 * DAY));

    expect(closed.awaitsPick).toBe(true);
    expect(closed.gateShort).toBe(true);
    expect(closed.pullEvents().map((each) => each.kind)).toEqual([
      'search.gate-settled',
    ]);
  });

  it('reopens gate (a) once for a pick that waited for another config pull request, as its own tasks could not decide it (R11-P1-104)', () => {
    const waitingForPullRequest = waiting()
      .gateTasksFound([1, 2].map(gateTask))
      .gateTimedOut(later(30 * DAY))
      .picked({ outcome: 'declined', reason: 'pull-request-open' });
    const keep = [CandidateId.of('candidate_one')];

    expect(waitingForPullRequest.waitsForPullRequest).toBe(true);

    const reopened = waitingForPullRequest.gateReopened(
      { needed: 3, waitDays: 21 },
      keep,
      later(31 * DAY),
    );

    expect(reopened.pick).toBeNull();
    expect(reopened.waitsForPullRequest).toBe(false);
    expect(reopened.waitsForGateTasks).toBe(true);
    expect(reopened.gate?.isReopened).toBe(true);
    expect(() =>
      reopened.gateReopened({ needed: 3, waitDays: 21 }, keep, later(32 * DAY)),
    ).toThrow(InvalidSearchError);
  });

  describe('once its gate reopened after it finished', () => {
    const reopened = (): Search =>
      waiting()
        .gateTasksFound([gateTask(1)])
        .gateTimedOut(later(30 * DAY))
        .gateReopened(
          { needed: 3, waitDays: 21 },
          [CandidateId.of('candidate_one')],
          later(31 * DAY),
        );
    const replayingAgain = (): Search => {
      const ids = ['again_seed', 'again_one'];
      const fresh = [4, 5, 6].map(gateTask);

      return reopened()
        .gateTasksFound(fresh)
        .gatedOn(
          fresh,
          () => ReplayId.of(ids.shift() ?? 'none'),
          later(32 * DAY),
        );
    };
    const at = later(33 * DAY);
    const stops = [
      ['requested', (search: Search) => search.stop(at, BY)],
      [
        'requested',
        (search: Search) => search.withdrawn(['pattern-a'], at, BY),
      ],
      ['turned-off', (search: Search) => search.turnOff(at)],
      ['judge-changed', (search: Search) => search.judgeChanged(at)],
      ['station-gone', (search: Search) => search.stationLeft(at)],
    ] as const;

    it.each(stops)(
      'stays finished when it is stopped as %s, and declines without a result, saying why its gate closed',
      (why, stop) => {
        for (const search of [reopened(), replayingAgain()]) {
          search.pullEvents();
          const stopped = stop(search);

          expect(stopped.current).toBe('finished');
          expect(stopped.stopReason).toBe(search.stopReason);
          expect(stopped.endedAt).toEqual(search.endedAt);
          expect(stopped.gateStoppedFor).toBe(why);
          expect(stopped.wantedNoMore).toBe(
            why === 'requested' || why === 'turned-off',
          );
          expect(stopped.pick).toEqual({
            outcome: 'declined',
            reason: 'inconclusive',
            decidedAt: at,
          });
          expect(stopped.gateShort).toBe(false);
          expect(stopped.awaitsPick).toBe(false);
          expect(stopped.runsReplays).toBe(false);
          expect(stopped.waitsForGateTasks).toBe(false);
          expect(
            stopped
              .pullEvents()
              .map((each) => each.kind)
              .filter((kind) => kind !== 'search.stop-requested'),
          ).toEqual(['search.pick-declined', 'search.gate-settled']);
        }
      },
    );

    it('is stopped once, and picks nothing when a replay it cancelled ends after all', () => {
      const stopped = replayingAgain().turnOff(at);

      expect(stopped.judgeChanged(at)).toBe(stopped);
      expect(() => stopped.stop(at, BY)).toThrow(SearchEndedError);

      stopped.pullEvents();
      const late = ['again_seed', 'again_one'].reduce(
        (built, id) =>
          built.recordReplayEndState(
            ReplayId.of(id),
            'finished',
            charged(1),
            later(34 * DAY),
            searchRunIds(),
            true,
          ),
        stopped,
      );

      expect(late.pick).toBe(stopped.pick);
      expect(late.spent.amount - stopped.spent.amount).toBe(2);
      expect(late.pullEvents()).toEqual([]);
    });

    it('goes on when only another ask is withdrawn', () => {
      const search = reopened();

      expect(search.withdrawn(['another'], at, BY)).toBe(search);
    });
  });

  it('restates an old decline as not proven as the pick reads it now, and nothing else', () => {
    const declined = waiting()
      .gateTasksFound([1].map(gateTask))
      .gateTimedOut(later(30 * DAY))
      .picked({ outcome: 'declined', reason: 'pattern-not-proven' });

    declined.pullEvents();
    const restated = declined.declineRestated(
      { outcome: 'declined', reason: 'catastrophic-loss' },
      later(31 * DAY),
    );

    expect(restated.pick).toEqual({
      outcome: 'declined',
      reason: 'catastrophic-loss',
      decidedAt: later(31 * DAY),
    });
    expect(restated.pullEvents()).toEqual([]);
    expect(() =>
      restated.declineRestated(
        { outcome: 'declined', reason: 'inconclusive' },
        later(32 * DAY),
      ),
    ).toThrow(InvalidSearchError);
  });

  it('can be stopped while it waits', () => {
    const stopped = waiting().stop(later(DAY), BY);

    expect(stopped.current).toBe('stopped');
    expect(stopped.stopReason).toBe('requested');
  });

  it('finishes without waiting when no candidate passed the screen', () => {
    const runIds = searchRunIds();
    const reproduced = searching(started(), runIds).reproduced(
      { tasks: 3, shown: 4, scored: 6, otherShown: 1, otherScored: 14 },
      later(1),
      runIds,
    );
    const ended = iterated(reproduced, 1, ['one'], runIds).heldOutFrom(
      {
        seed: {
          ...scoredAs('live', true),
          candidateId: reproduced.seed.candidateId,
        },
        candidates: [scoredAs('one')],
      },
      () => heldOut,
      later(2),
      new Map([
        ['candidate_one', { tasks: 3, seedRecurs: 3, candidateRecurs: 3 }],
      ]),
    );

    expect(ended.current).toBe('finished');
    expect(ended.gate?.isFrozen).toBe(false);
  });
});
