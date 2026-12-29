import { Candidate } from '@replays/domain/aggregates/candidate.aggregate';
import { ReplaySet } from '@replays/domain/aggregates/replay-set.aggregate';
import { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { MAX_QUEUE_ATTEMPTS } from '@replays/domain/entities/replay-entry.entity';
import { ReplayBaselineRequested } from '@replays/domain/events/replay-baseline-requested.event';
import { ReplayCeilingReached } from '@replays/domain/events/replay-ceiling-reached.event';
import { ReplayDeleted } from '@replays/domain/events/replay-deleted.event';
import { ReplayEnded } from '@replays/domain/events/replay-ended.event';
import { ReplayEntryConcluded } from '@replays/domain/events/replay-entry-concluded.event';
import { ReplayJudgingRequested } from '@replays/domain/events/replay-judging-requested.event';
import { ReplayLetGoOfSet } from '@replays/domain/events/replay-let-go-of-set.event';
import { ReplayRecheckRequested } from '@replays/domain/events/replay-recheck-requested.event';
import { ReplayRejudgingRequested } from '@replays/domain/events/replay-rejudging-requested.event';
import { ReplaySpendChanged } from '@replays/domain/events/replay-spend-changed.event';
import { ReplayStarted } from '@replays/domain/events/replay-started.event';
import { ReplayStopRequested } from '@replays/domain/events/replay-stop-requested.event';
import { ReplayStopped } from '@replays/domain/events/replay-stopped.event';
import { InvalidMoneyError } from '@replays/domain/exceptions/invalid-money.error';
import { InvalidReplayError } from '@replays/domain/exceptions/invalid-replay.error';
import { NotACalibrationError } from '@replays/domain/exceptions/not-a-calibration.error';
import { ReplayEndedError } from '@replays/domain/exceptions/replay-ended.error';
import { ReplaySetStationGoneError } from '@replays/domain/exceptions/replay-set-station-gone.error';
import {
  aReplay,
  aSet,
  BY,
  candidateOf,
  concludedAll,
  endOf,
  FINGERPRINT,
  later,
  measuresOf,
  measuresSpending,
  premeteredMeasuresOf,
  NOW,
  JUDGE,
  ranToEnd,
  REFERENCE_MET,
  runIds,
  SEARCH_ID,
  STATION,
  slots,
  pairVerdictOf,
  runOf,
} from '@replays/domain/replays.fake-spec';
import { referenced } from '@replays/domain/value-objects/accepted-reference.fake-spec';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { ChangeChecks } from '@replays/domain/value-objects/change-checks.vo';
import { EntryMeasures } from '@replays/domain/value-objects/entry-measures.vo';
import { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import {
  type ClaimMarks,
  ONE_CLAIM_MARK,
  TWO_CLAIM_MARKS,
} from '@replays/domain/value-objects/judging-attempt';
import { MeteredUse } from '@replays/domain/value-objects/metered-use.vo';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { MAX_REPEATS } from '@replays/domain/value-objects/replay-repeats';
import { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { ReplayStartDetail } from '@replays/domain/value-objects/replay-start-detail.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { SetUsers } from '@replays/domain/value-objects/set-users.vo';
import { A_TEAM_JUDGE } from '@replays/domain/value-objects/team-judge.fake-spec';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { ConfigurationChange } from '@shared-kernel/domain/value-objects/configuration-change.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

const run = (at: number) => RunId.of(`replay_run_${at}`);

// A set that asks the same question of the replays of every run.
const setAsking = (question: 'change' | 'handover') => ({
  referenceQuestion: question,
  referenceOf: () => ({ question }),
});

const SEARCH = SearchId.of('search_1');

const reserved = (replay: Replay, room: number): Replay =>
  replay.reserving(slots(room), runIds(), new Date());

const stopRequested = (replay: Replay) =>
  new ReplayStopRequested(
    replay.id,
    replay.teamId,
    ConfigurationChange.updated(
      { resource: 'replay', id: replay.id.value, key: replay.id.value },
      BY,
    ),
  );

const stateOf = (replay: Replay): Parameters<typeof Replay.rehydrate>[0] => ({
  id: replay.id,
  station: replay.station,
  setId: replay.setId,
  candidateId: replay.candidateId,
  liveCandidate: replay.liveCandidate,
  baseline: replay.baseline,
  checked: replay.checked,
  rubricVersion: replay.rubricVersion,
  scoringHash: replay.scoringHash,
  judgedBy: replay.judgedBy,
  ceiling: replay.ceiling,
  unpricedRate: replay.unpricedRate,
  plannedRate: replay.plannedRate,
  runSubset: replay.runSubset,
  answers: replay.answers,
  repeats: replay.repeats,
  calibration: replay.calibration,
  referenceReplayId: replay.referenceReplayId,
  pairwiseReferenceId: replay.pairwiseReferenceId,
  searchId: replay.searchId,
  patternClaim: replay.patternClaim,
  claimMarks: replay.claimMarks,
  stage: replay.stage,
  entries: replay.entries,
  startedAt: replay.startedAt,
  version: replay.version,
  judgingPart: replay.judgingPart,
});

describe('Replay', () => {
  it('takes the verdict of a comparison that a server before this one ordered for a check', () => {
    const baseline = concludedAll(
      aReplay({
        id: 'baseline_1',
        count: 1,
        baseline: true,
        candidate: candidateOf('live', 'candidate_live', JUDGE),
      }),
    );
    const ordered = concludedAll(
      aReplay({
        id: 'replay_1',
        count: 1,
        pairwiseReferenceId: 'baseline_1',
        searchId: SEARCH_ID,
        candidate: candidateOf('searched', 'candidate_proposed', JUDGE),
      }),
    ).pairAgainst(baseline.asPairingReference, () => true);
    const checked = Replay.rehydrate({ ...stateOf(ordered), searchId: null });
    const judged = checked.pair(
      runOf('replay_1', 0),
      runOf('baseline_1', 0),
      pairVerdictOf('win'),
    );

    expect(checked.pairs).toBe(false);
    expect(judged.entries[0]?.pairing?.verdict?.outcome).toBe('win');
    expect(judged.current).toBe('finished');
  });

  it('refuses to load a stored replay that breaks how a replay starts or ends', () => {
    const stored = stateOf(aReplay({ count: 2 }));

    expect(Replay.rehydrate(stored).current).toBe('queued');
    expect(() => Replay.rehydrate({ ...stored, entries: [] })).toThrow(
      InconsistentStateError,
    );
    expect(() =>
      Replay.rehydrate({ ...stored, referenceReplayId: stored.id }),
    ).toThrow(InconsistentStateError);
  });

  it('refuses to load a baseline or calibration of a candidate that is not the live config', () => {
    const stored = stateOf(
      aReplay({ count: 2, candidate: candidateOf('live'), baseline: true }),
    );

    expect(() => Replay.rehydrate({ ...stored, liveCandidate: false })).toThrow(
      InconsistentStateError,
    );
  });

  describe('the facts its readers select on', () => {
    it('calibrates the station outside a search, by hand or growing a calibration, while it replays (R10-10)', () => {
      const calibration = aReplay({
        candidate: candidateOf('live'),
        repeats: 2,
        calibration: true,
      });
      const growth = aReplay({
        candidate: candidateOf('live'),
        runSubset: [RunId.of('original_2')],
        repeats: 2,
        grows: 'replay_0',
      });

      expect(calibration.calibratesOutsideSearchNow).toBe(true);
      expect(growth.calibratesOutsideSearchNow).toBe(true);
      expect(
        calibration.stop(NOW, BY, 'search-ended').calibratesOutsideSearchNow,
      ).toBe(false);
      expect(
        aReplay({
          candidate: candidateOf('live'),
          repeats: 2,
          calibration: true,
          searchId: SEARCH,
        }).calibratesOutsideSearchNow,
      ).toBe(false);
      expect(
        aReplay({ count: 2, candidate: candidateOf('live') })
          .calibratesOutsideSearchNow,
      ).toBe(false);
    });

    it('is stopped by a person as a calibration of the station only when it calibrates outside a search, or is a seed its ended search kept to calibrate (R11-F5)', () => {
      const calibration = aReplay({
        candidate: candidateOf('live'),
        repeats: 2,
        calibration: true,
      });
      const stopped = calibration.stopCalibration(NOW, BY);

      expect(stopped.current).toBe('stopped');
      expect(stopped.calibratesOutsideSearchNow).toBe(false);
      expect(() => stopped.stopCalibration(NOW, BY)).toThrow(ReplayEndedError);
      expect(() =>
        aReplay({
          candidate: candidateOf('live'),
          repeats: 2,
          calibration: true,
          searchId: SEARCH,
        }).stopCalibration(NOW, BY),
      ).toThrow(NotACalibrationError);
      expect(
        aReplay({
          candidate: candidateOf('live'),
          repeats: 2,
          calibration: true,
          searchId: SEARCH,
        }).stopCalibration(NOW, BY, true).current,
      ).toBe('stopped');
      expect(() =>
        aReplay({ count: 2, candidate: candidateOf('live') }).stopCalibration(
          NOW,
          BY,
        ),
      ).toThrow(NotACalibrationError);
    });

    it('serves as its set’s baseline while it is a baseline that has not ended early', () => {
      const baseline = aReplay({
        count: 2,
        candidate: candidateOf('live'),
        baseline: true,
      });

      expect(baseline.servesAsBaseline).toBe(true);
      expect(concludedAll(baseline).servesAsBaseline).toBe(true);
      expect(baseline.stop(NOW, BY, 'search-ended').servesAsBaseline).toBe(
        false,
      );
      expect(
        aReplay({ count: 2, candidate: candidateOf('live') }).servesAsBaseline,
      ).toBe(false);
    });

    it('is a sample of its set’s health once a whole-set replay of the live config outside a search finished', () => {
      const live = aReplay({ count: 2, candidate: candidateOf('live') });

      expect(live.isHealthSample).toBe(false);
      expect(concludedAll(live).isHealthSample).toBe(true);
      expect(
        concludedAll(
          aReplay({
            count: 2,
            candidate: candidateOf('live'),
            searchId: SEARCH,
          }),
        ).isHealthSample,
      ).toBe(false);
      expect(
        concludedAll(
          aReplay({
            count: 2,
            candidate: candidateOf('live'),
            runSubset: [RunId.of('original_0')],
          }),
        ).isHealthSample,
      ).toBe(false);
      expect(
        concludedAll(aReplay({ count: 2, candidate: candidateOf('searched') }))
          .isHealthSample,
      ).toBe(false);
    });
  });

  describe('starting', () => {
    it('is queued with one waiting entry per run of its set, in order', () => {
      const replay = aReplay({ count: 3 });

      expect(replay.current).toBe('queued');
      expect(replay.entries.map((each) => each.original.value)).toEqual([
        'original_0',
        'original_1',
        'original_2',
      ]);
      expect(replay.entries.every((each) => each.isWaiting)).toBe(true);
      expect(replay.isInProgress).toBe(true);
    });

    it('replays each run as many times as requested, every first repeat before any second, each at a place of its own', () => {
      const replay = aReplay({ count: 2, repeats: 3 });

      expect(replay.repeats).toBe(3);
      expect(
        replay.entries.map((each) => [
          each.position,
          each.original.value,
          each.repeat,
        ]),
      ).toEqual([
        [0, 'original_0', 1],
        [1, 'original_1', 1],
        [2, 'original_0', 2],
        [3, 'original_1', 2],
        [4, 'original_0', 3],
        [5, 'original_1', 3],
      ]);
      expect(replay.originals.map((each) => each.value)).toEqual([
        'original_0',
        'original_1',
      ]);
      expect(aReplay().repeats).toBe(1);
    });

    it('sends out the first two repeats of each run together, and later repeats after every pair', () => {
      const replay = reserved(aReplay({ count: 2, repeats: 3 }), 6);
      const order = replay.entries
        .filter((each) => each.slot !== null)
        .sort((one, other) => (one.slot ?? 0) - (other.slot ?? 0))
        .map((each) => [each.original.value, each.repeat]);

      expect(order).toEqual([
        ['original_0', 1],
        ['original_0', 2],
        ['original_1', 1],
        ['original_1', 2],
        ['original_0', 3],
        ['original_1', 3],
      ]);
    });

    it('replays each run from 1 to 5 times', () => {
      expect(() => aReplay({ repeats: 0 })).toThrow(InvalidReplayError);
      expect(() => aReplay({ repeats: 6 })).toThrow(InvalidReplayError);
      expect(() => aReplay({ repeats: 1.5 })).toThrow(InvalidReplayError);
      expect(aReplay({ repeats: 5 }).entries).toHaveLength(15);
    });

    it('grows a calibration only on part of the set, by the live config, each run twice, outside a search (DOP-49)', () => {
      const growing = {
        candidate: candidateOf('live'),
        runSubset: [RunId.of('original_2')],
        repeats: 2,
        grows: 'replay_0',
      };

      expect(aReplay(growing).grows?.value).toBe('replay_0');
      expect(() =>
        aReplay({ candidate: candidateOf('live'), repeats: 2, grows: 'r_0' }),
      ).toThrow(InvalidReplayError);
      expect(() =>
        aReplay({ ...growing, candidate: candidateOf('searched') }),
      ).toThrow(InvalidReplayError);
      expect(() => aReplay({ ...growing, repeats: 1 })).toThrow(
        InvalidReplayError,
      );
      expect(() =>
        aReplay({ ...growing, searchId: SearchId.of('search_1') }),
      ).toThrow(InvalidReplayError);
    });

    it('replays at least one run', () => {
      expect(() => aReplay({ count: 0 })).toThrow(InvalidReplayError);
    });

    it('is a baseline only of the live config', () => {
      expect(() =>
        aReplay({ candidate: candidateOf('searched'), baseline: true }),
      ).toThrow(InvalidReplayError);
      expect(
        aReplay({ candidate: candidateOf('live'), baseline: true }).baseline,
      ).toBe(true);
    });

    it('replays a candidate only at the set’s station', () => {
      const elsewhere = { ...STATION, stationId: StationId.of('station_ship') };
      const set = ReplaySet.create({
        id: ReplaySetId.of('set_2'),
        station: elsewhere,
        at: NOW,
      }).refresh(
        referenced({
          add: [
            {
              runId: RunId.of('original_0'),
              taskId: TaskId.of('task_0'),
              stationId: StationId.of('station_ship'),
              unreplayableReason: null,
              reason: null,
              endedAt: NOW,
            },
          ],
          remove: [],
        }),
        NOW,
        SetUsers.none(),
      );

      expect(() =>
        Replay.start({
          judge: A_TEAM_JUDGE,
          id: ReplayId.of('replay_1'),
          set: set.snapshot,
          candidate: candidateOf('searched').asReplayed,
          baseline: false,
          ceiling: Money.ceiling(1, 'USD'),
          at: NOW,
          by: BY,
        }),
      ).toThrow(InvalidReplayError);
    });

    it('starts nothing of a set whose station is gone', () => {
      expect(() =>
        Replay.start({
          judge: A_TEAM_JUDGE,
          id: ReplayId.of('replay_1'),
          set: aSet(1).stationLeft(NOW).snapshot,
          candidate: candidateOf('searched').asReplayed,
          baseline: false,
          ceiling: Money.ceiling(1, 'USD'),
          at: NOW,
          by: BY,
        }),
      ).toThrow(ReplaySetStationGoneError);
    });

    it('is capped at more than nothing and at most a thousand', () => {
      expect(() => Money.ceiling(0, 'USD')).toThrow(InvalidMoneyError);
      expect(() => Money.ceiling(1_001, 'USD')).toThrow('at most 1,000');
      expect(() => Money.ceiling(5, 'dollars')).toThrow(InvalidMoneyError);
      expect(Money.ceiling(5, 'usd').currency).toBe('USD');
    });

    it('adds spend up exactly, so spend meets a ceiling at the very amount', () => {
      const spent = Money.of(0.1, 'USD').plus(Money.of(0.2, 'USD'));

      expect(spent.amount).toBe(0.3);
      expect(spent.meets(Money.ceiling(0.3, 'USD'))).toBe(true);
    });
  });

  describe('dispatching', () => {
    it('hands runs to as many waiting entries as there is room for, in order, and is then running', () => {
      const replay = reserved(aReplay({ count: 3 }), 2);

      expect(replay.current).toBe('running');
      expect(replay.entries.map((each) => each.run?.value ?? null)).toEqual([
        'replay_run_0',
        'replay_run_1',
        null,
      ]);
      expect(replay.occupying).toHaveLength(2);
      expect(replay.unconfirmed).toHaveLength(2);
    });

    it('hands out nothing without room', () => {
      const replay = aReplay();

      expect(replay.reserving(slots(0), runIds(), new Date())).toBe(replay);
    });

    it('takes a run as queued once Work queued it', () => {
      const replay = reserved(aReplay(), 1).confirm(run(0), FINGERPRINT, NOW);

      expect(replay.unconfirmed).toEqual([]);
      expect(replay.occupying).toHaveLength(1);
    });

    it('ends an entry Work could not queue, saying why', () => {
      const replay = reserved(aReplay({ count: 2 }), 1).unreplayable(
        run(0),
        'archive-gone',
        NOW,
      );

      expect(replay.entries[0]?.ending).toBe('unreplayable');
      expect(replay.entries[0]?.unreplayableReason).toBe('archive-gone');
      expect(replay.occupying).toEqual([]);
    });

    it('ignores word of a run it never handed out', () => {
      const replay = aReplay();

      expect(
        replay.recordRunEnd(RunId.of('elsewhere'), endOf('completed')),
      ).toBe(replay);
    });
  });

  describe('running a task again after its runner’s usage limit (R10-36)', () => {
    const limited = (replay: Replay, at: RunId) =>
      replay
        .confirm(at, FINGERPRINT, NOW)
        .recordRunEnd(at, endOf('failed', { failure: 'usage-limited' }))
        .measure(at, measuresOf(0.25), later(61_000));
    const QUARTER_HOUR = 15 * 60_000;

    it('puts the task back to wait, scores nothing and keeps what the run spent', () => {
      const replay = limited(reserved(aReplay({ count: 1 }), 1), run(0));
      const entry = present(firstOf(replay.entries));

      expect(entry.run).toBeNull();
      expect(entry.isWaiting).toBe(true);
      expect(entry.succeeded).toBeNull();
      expect(entry.retried.map((each) => each.run)).toEqual([run(0)]);
      expect(entry.dueAt).toEqual(later(60_000 + QUARTER_HOUR));
      expect(replay.spent.amount).toBeCloseTo(0.25);
      expect(replay.current).toBe('running');
      expect(replay.pullEvents()).not.toContainEqual(
        expect.objectContaining({ kind: 'replay.entry-concluded' }),
      );
    });

    it('sends the task out again only once its wait is over, as a new run', () => {
      const replay = limited(reserved(aReplay({ count: 1 }), 1), run(0));
      const ids = () => RunId.of('replay_run_again');

      expect(replay.reserving(slots(1), ids, later(60_000))).toBe(replay);

      const again = replay.reserving(
        slots(1),
        ids,
        later(60_000 + QUARTER_HOUR),
      );

      expect(again.entries[0]?.run).toEqual(RunId.of('replay_run_again'));
      expect(again.entries[0]?.dueAt).toBeNull();
      expect(again.ran(run(0))).toBe(false);
    });

    it('ignores later word of the run it gave up', () => {
      const replay = limited(reserved(aReplay({ count: 1 }), 1), run(0));

      expect(replay.recordRunEnd(run(0), endOf('completed'))).toBe(replay);
    });

    it('waits longer each time, and after six runs at the limit leaves the task unscored', () => {
      let replay = aReplay({ count: 1 });
      const dues: (Date | null)[] = [];

      for (let tries = 0; tries < 6; tries += 1) {
        const at = RunId.of(`replay_run_try_${tries}`);

        replay = limited(
          replay.reserving(slots(1), () => at, later(24 * 60 * 60_000)),
          at,
        );
        dues.push(replay.entries[0]?.dueAt ?? null);
      }

      const waits = dues
        .slice(0, 5)
        .map(
          (each) => ((each?.getTime() ?? 0) - later(60_000).getTime()) / 60_000,
        );

      expect(waits).toEqual([15, 30, 60, 120, 120]);
      expect(replay.entries[0]?.hasEnded).toBe(true);
      expect(replay.entries[0]?.succeeded).toBeNull();
      expect(replay.entries[0]?.reasons.map((each) => each.detail)).toEqual([
        'usage-limited',
      ]);
      expect(replay.current).toBe('finished');
      expect(replay.spent.amount).toBeCloseTo(1.5);
    });

    it('charges a run at the limit that its harness did not price at the unpriced rate, so its ceiling still counts it', () => {
      const replay = reserved(aReplay({ count: 1, unpricedRate: 3 }), 1)
        .confirm(run(0), FINGERPRINT, NOW)
        .recordRunEnd(run(0), endOf('failed', { failure: 'usage-limited' }))
        .measure(run(0), premeteredMeasuresOf(null), later(61_000));

      expect(replay.entries[0]?.retried).toHaveLength(1);
      expect(replay.unpricedRuns).toBe(1);
      expect(replay.charged.amount).toBeCloseTo(3);
    });

    it('scores a run that exited for its own work as a failure, and does not run it again', () => {
      const replay = reserved(aReplay({ count: 1 }), 1)
        .confirm(run(0), FINGERPRINT, NOW)
        .recordRunEnd(run(0), endOf('failed'))
        .measure(run(0), measuresOf(0.25), later(61_000));

      expect(replay.entries[0]?.run).toEqual(run(0));
      expect(replay.entries[0]?.succeeded).toBe(false);
      expect(replay.entries[0]?.retried).toEqual([]);
    });

    it('does not run a task again once the replay stopped dispatching', () => {
      const replay = limited(
        reserved(aReplay({ count: 2 }), 1).stop(NOW, BY, 'requested'),
        run(0),
      );

      expect(replay.entries[0]?.run).toEqual(run(0));
      expect(replay.entries[0]?.succeeded).toBeNull();
      expect(replay.entries[0]?.retried).toEqual([]);
    });
  });

  describe('replaying some tasks first', () => {
    it('puts the given tasks first, and hands out their paired repeats before any other task (DOP-10)', () => {
      const set = aSet(5);
      const last = set.entries.slice(3).map((each) => each.taskId);
      const replay = Replay.start({
        judge: A_TEAM_JUDGE,
        id: ReplayId.of('replay_first'),
        set: set.snapshot,
        candidate: candidateOf('live').asReplayed,
        baseline: true,
        ceiling: Money.ceiling(30, 'USD'),
        repeats: 3,
        searchId: SEARCH,
        firstTasks: last,
        at: NOW,
        by: BY,
      });

      expect(replay.originals.slice(0, 2)).toEqual(
        set.entries.slice(3).map((each) => each.runId),
      );

      const handedOut = reserved(replay, 4).entries.filter(
        (each) => each.run !== null,
      );

      expect(handedOut.map((each) => [each.taskId.value, each.repeat])).toEqual(
        [
          [last[0].value, 1],
          [last[1].value, 1],
          [last[0].value, 2],
          [last[1].value, 2],
        ],
      );
    });

    it('takes the given tasks in the order given, so a capped seed pairs the searched tasks though they come last in the set (DOP-48)', () => {
      const set = aSet(5);
      const tasks = set.entries.map((each) => each.taskId);
      const order = [tasks[4], tasks[2], tasks[0]];
      const replay = Replay.start({
        judge: A_TEAM_JUDGE,
        id: ReplayId.of('replay_ordered'),
        set: set.snapshot,
        candidate: candidateOf('live').asReplayed,
        baseline: true,
        ceiling: Money.ceiling(30, 'USD'),
        repeats: 3,
        searchId: SEARCH,
        firstTasks: order,
        at: NOW,
        by: BY,
      });

      expect(replay.originals).toEqual(
        [4, 2, 0, 1, 3].map((at) => set.entries[at].runId),
      );
      expect(
        reserved(replay, 4)
          .entries.filter((each) => each.run !== null)
          .map((each) => [each.taskId.value, each.repeat]),
      ).toEqual([
        [tasks[4].value, 1],
        [tasks[2].value, 1],
        [tasks[4].value, 2],
        [tasks[2].value, 2],
      ]);
    });
  });

  describe('wanting a baseline', () => {
    it('says it wants one under a reserved id, against the live config, with the terms decided for it', () => {
      const replay = Replay.start({
        judge: A_TEAM_JUDGE,
        id: ReplayId.of('replay_1'),
        set: aSet(1).snapshot,
        candidate: candidateOf('searched').asReplayed,
        baseline: false,
        ceiling: Money.ceiling(3, 'USD'),
        at: NOW,
        by: BY,
        wanting: {
          id: ReplayId.of('replay_2'),
          candidate: candidateOf('live').asReplayed,
          ceiling: Money.ceiling(9, 'USD'),
          repeats: 3,
        },
      });

      expect(replay.pullEvents()).toEqual([
        new ReplayStarted(
          replay.id,
          replay.teamId,
          ConfigurationChange.created(
            { resource: 'replay', id: 'replay_1', key: 'replay_1' },
            BY,
            ReplayStartDetail.of({
              setId: replay.setId,
              candidateId: candidateOf('searched').id,
              baseline: false,
              ceiling: Money.ceiling(3, 'USD'),
              repeats: 1,
              calibration: false,
            }),
          ),
        ),
        new ReplayBaselineRequested(
          replay.id,
          replay.workspaceId,
          replay.setId,
          ReplayId.of('replay_2'),
          candidateOf('live').id,
          Money.ceiling(9, 'USD'),
          null,
          1,
          3,
          [],
        ),
      ]);
    });

    it('wants no baseline of a searched candidate, nor when it is the baseline', () => {
      for (const [baseline, wanted] of [
        [false, candidateOf('searched')],
        [true, candidateOf('live')],
      ] as const) {
        expect(() =>
          Replay.start({
            judge: A_TEAM_JUDGE,
            id: ReplayId.of('replay_1'),
            set: aSet(1).snapshot,
            candidate: candidateOf('live').asReplayed,
            baseline,
            ceiling: Money.ceiling(3, 'USD'),
            at: NOW,
            by: BY,
            wanting: {
              id: ReplayId.of('replay_2'),
              candidate: wanted.asReplayed,
              ceiling: Money.ceiling(3, 'USD'),
              repeats: 1,
            },
          }),
        ).toThrow(InvalidReplayError);
      }
    });
  });

  describe('handed the answer', () => {
    const oracle = () =>
      Candidate.oracleOf(candidateOf('live'), {
        id: CandidateId.of('candidate_oracle'),
        at: NOW,
      });
    const finishedLive = (
      over: { runSubset?: readonly RunId[]; searchId?: SearchId } = {},
    ) =>
      concludedAll(
        aReplay({
          id: 'replay_live',
          candidate: candidateOf('live'),
          baseline: !over.runSubset && !over.searchId,
          ...over,
        }),
      );
    const answers = [
      { run: RunId.of('original_0'), answer: 'accepted' as const },
      { run: RunId.of('original_2'), answer: 'sent-back' as const },
    ];
    const handed = (
      against: Replay,
      more: Partial<Parameters<typeof Replay.start>[0]> = {},
    ) =>
      Replay.start({
        judge: A_TEAM_JUDGE,
        id: ReplayId.of('replay_oracle'),
        set: aSet(3).snapshot,
        candidate: oracle().asReplayed,
        baseline: false,
        ceiling: Money.ceiling(10, 'USD'),
        at: NOW,
        by: BY,
        oracle: {
          answers,
          against: against.asOracleReference,
          live: candidateOf('live').asReplayed,
        },
        ...more,
      });

    it('replays only the answered runs, records each answer and compares with the finished whole-set replay', () => {
      const replay = handed(finishedLive());

      expect(replay.isOracle).toBe(true);
      expect(replay.runSubset?.map((each) => each.value)).toEqual([
        'original_0',
        'original_2',
      ]);
      expect(replay.referenceReplayId?.value).toBe('replay_live');
      expect(replay.answerTo(RunId.of('original_0'))).toBe('accepted');
      expect(replay.answerTo(RunId.of('original_2'))).toBe('sent-back');
      expect(replay.answerTo(RunId.of('original_1'))).toBeNull();
    });

    it('is rejected against a replay that is unfinished, partial or part of a search', () => {
      for (const against of [
        aReplay({ id: 'replay_live', candidate: candidateOf('live') }),
        finishedLive({ runSubset: [RunId.of('original_0')] }),
        finishedLive({ searchId: SEARCH }),
      ]) {
        expect(() => handed(against)).toThrow(InvalidReplayError);
      }
    });

    it('takes a ceiling no higher than the replay it compares with', () => {
      const against = finishedLive();

      expect(
        handed(against, { ceiling: Money.ceiling(4, 'USD') }).ceiling.amount,
      ).toBe(4);
      expect(() =>
        handed(against, { ceiling: Money.ceiling(20, 'USD') }),
      ).toThrow(InvalidReplayError);
    });

    it('is rejected against a replay it cannot be read beside: another config, other repeats or a higher ceiling', () => {
      const against = finishedLive();

      for (const more of [
        { repeats: 2 },
        { ceiling: Money.ceiling(20, 'USD') },
        {
          oracle: {
            answers,
            against: against.asOracleReference,
            live: candidateOf('live', 'candidate_other').asReplayed,
          },
        },
        {
          oracle: {
            answers,
            against: concludedAll(
              aReplay({
                id: 'replay_proposed',
                candidate: candidateOf('searched'),
              }),
            ).asOracleReference,
            live: candidateOf('live').asReplayed,
          },
        },
      ]) {
        expect(() => handed(against, more)).toThrow(InvalidReplayError);
      }
    });

    it('is rejected side by side, in a search, beside chosen runs, or without the answer', () => {
      const against = finishedLive();

      for (const more of [
        { pairwiseReferenceId: ReplayId.of('replay_live') },
        { searchId: SEARCH },
        { runSubset: [RunId.of('original_0')] },
        { oracle: undefined },
        { candidate: candidateOf('live').asReplayed },
      ]) {
        expect(() => handed(against, more)).toThrow(InvalidReplayError);
      }
    });
  });

  it('wants no baseline on terms a baseline may not have', () => {
    for (const terms of [{ repeats: 0 }, { repeats: MAX_REPEATS + 1 }]) {
      expect(() =>
        Replay.start({
          judge: A_TEAM_JUDGE,
          id: ReplayId.of('replay_1'),
          set: aSet(1).snapshot,
          candidate: candidateOf('searched').asReplayed,
          baseline: false,
          ceiling: Money.ceiling(3, 'USD'),
          at: NOW,
          by: BY,
          wanting: {
            id: ReplayId.of('replay_2'),
            candidate: candidateOf('live').asReplayed,
            ceiling: Money.ceiling(3, 'USD'),
            ...terms,
          },
        }),
      ).toThrow(InvalidReplayError);
    }
  });

  describe('settling whether a replay of the answer starts', () => {
    const live = (endedAt: number) =>
      concludedAll(aReplay({ id: 'replay_live' }), { endedAt: later(endedAt) });
    const answer = aReplay({ id: 'replay_answer' });

    it('settles every live replay while it goes, and once it finished', () => {
      const finished = concludedAll(answer, { endedAt: later(100_000) });

      expect(answer.settlesOracleFor(live(200_000))).toBe(true);
      expect(finished.settlesOracleFor(live(200_000))).toBe(true);
    });

    it('settles only live replays that finished before it, once it ended early', () => {
      for (const ended of [
        answer.stop(later(100_000), BY, 'requested'),
        answer.spentSoFarAt(answer.ceiling, answer.ceiling, later(100_000)),
      ]) {
        expect(ended.endedEarly).toBe(true);
        expect(ended.settlesOracleFor(live(90_000))).toBe(true);
        expect(ended.settlesOracleFor(live(100_000))).toBe(true);
        expect(ended.settlesOracleFor(live(100_001))).toBe(false);
      }
    });
  });

  describe('deleting', () => {
    it('names its runs in flight to cancel unless it was stopped already', () => {
      const inProgress = reserved(aReplay({ count: 2 }), 1);
      const deleted = inProgress.delete();
      const released = new ReplayLetGoOfSet(
        inProgress.id,
        inProgress.workspaceId,
        inProgress.station.lineId,
        inProgress.station.stationId,
      );

      expect(deleted.isDeleted).toBe(true);
      expect(deleted.pullEvents()).toEqual([
        new ReplayDeleted(
          inProgress.id,
          inProgress.workspaceId,
          inProgress.teamId,
          [run(0)],
        ),
        new ReplayEnded(inProgress.id, inProgress.workspaceId, null, 'deleted'),
        released,
      ]);

      const stopped = inProgress.stop(NOW, BY, 'search-ended');
      stopped.pullEvents();
      expect(stopped.delete().pullEvents()).toEqual([
        new ReplayDeleted(
          inProgress.id,
          inProgress.workspaceId,
          inProgress.teamId,
          [],
        ),
        released,
      ]);
    });

    it('lets go of no set when it was no longer in progress (DOP-46)', () => {
      const ended = ranToEnd(
        reserved(aReplay({ count: 1 }), 1),
        run(0),
        'completed',
        1,
      );
      ended.pullEvents();

      expect(
        ended
          .delete()
          .pullEvents()
          .filter((each) => each instanceof ReplayLetGoOfSet),
      ).toEqual([]);
    });
  });

  describe('queueing', () => {
    it('records the fingerprint its run was queued under', () => {
      const replay = reserved(aReplay(), 1).confirm(run(0), FINGERPRINT, NOW);

      expect(replay.entries[0]?.fingerprint).toBe(FINGERPRINT);
    });

    it(`gives up on a run Work failed to queue ${MAX_QUEUE_ATTEMPTS} times only when told to, then freeing its slot`, () => {
      let replay = reserved(aReplay({ count: 2 }), 1);

      for (let at = 1; at < MAX_QUEUE_ATTEMPTS; at += 1) {
        replay = replay.recordQueueFailure(run(0), NOW);
      }
      expect(replay.entries[0]?.queueAttempts).toBe(MAX_QUEUE_ATTEMPTS - 1);
      expect(replay.occupying).toHaveLength(1);

      replay = replay.recordQueueFailure(run(0), NOW);
      expect(replay.entries[0]?.isExhausted).toBe(true);
      expect(replay.occupying).toHaveLength(1);

      replay = replay.exhaust(run(0), NOW);
      expect(replay.entries[0]?.unreplayableReason).toBe('dispatch-failed');
      expect(replay.occupying).toEqual([]);
    });
  });

  describe('results', () => {
    it('ends an entry once its run ended and its usage was recorded, in either order', () => {
      const started = reserved(aReplay({ count: 2 }), 2);
      const endedFirst = started
        .recordRunEnd(run(0), endOf('completed'))
        .measure(run(0), measuresOf(1), NOW);
      const usageFirst = started
        .measure(run(0), measuresOf(1), NOW)
        .recordRunEnd(run(0), endOf('completed'));

      for (const replay of [endedFirst, usageFirst]) {
        expect(replay.entries[0]?.hasEnded).toBe(true);
        expect(replay.entries[0]?.ending).toBe('completed');
        expect(replay.occupying).toHaveLength(1);
      }
      expect(
        started.recordRunEnd(run(0), endOf('completed')).entries[0]?.hasEnded,
      ).toBe(false);
    });

    it('ends the entry of a cancelled run once its usage comes, as any other, as stopped', () => {
      const cancelled = reserved(aReplay({ count: 2 }), 1).recordRunEnd(
        run(0),
        endOf('cancelled'),
      );
      const measured = cancelled.measure(run(0), measuresOf(1), NOW);

      expect(cancelled.entries[0]?.hasEnded).toBe(false);
      expect(measured.entries[0]?.hasEnded).toBe(true);
      expect(measured.entries[0]?.ending).toBe('stopped');
      expect(measured.spent.amount).toBe(1);
    });

    it('lets go of the runner slot of an entry once its run ended, while it still waits for its usage', () => {
      const ended = reserved(aReplay({ count: 2 }), 1).recordRunEnd(
        run(0),
        endOf('cancelled'),
      );

      expect(ended.occupying).toHaveLength(1);
      expect(ended.entries[0]?.holdsARunner).toBe(false);
      expect(reserved(aReplay({ count: 2 }), 1).entries[0]?.holdsARunner).toBe(
        true,
      );
    });

    it('concludes an entry measured after its run ended once, also once its replay finished without the measures, so its pairing still happens', () => {
      const ended = reserved(aReplay({ count: 1 }), 1)
        .confirm(run(0), FINGERPRINT, NOW)
        .recordRunEnd(run(0), endOf('cancelled'));
      const finishedBefore = Replay.rehydrate({
        ...stateOf(ended),
        stage: { kind: 'finished', endedAt: later(1), stop: null },
      });

      ended.pullEvents();

      const concluded = (replay: Replay) =>
        replay
          .measure(run(0), measuresOf(1), later(2))
          .pullEvents()
          .filter((each) => each instanceof ReplayEntryConcluded);

      expect(concluded(ended)).toHaveLength(1);
      expect(concluded(finishedBefore)).toHaveLength(1);
    });

    it('says a finished search replay’s spend changed when a late measure changes it, so its search charges it again', () => {
      const ended = reserved(aReplay({ count: 1, searchId: SEARCH }), 1)
        .confirm(run(0), FINGERPRINT, NOW)
        .recordRunEnd(run(0), endOf('cancelled'));
      const finishedBefore = Replay.rehydrate({
        ...stateOf(ended),
        stage: { kind: 'finished', endedAt: later(1), stop: null },
      });
      const unsearched = Replay.rehydrate({
        ...stateOf(
          reserved(aReplay({ count: 1 }), 1).recordRunEnd(
            run(0),
            endOf('cancelled'),
          ),
        ),
        stage: { kind: 'finished', endedAt: later(1), stop: null },
      });

      const spendChanged = (replay: Replay) =>
        replay
          .measure(run(0), measuresOf(1), later(2))
          .pullEvents()
          .filter((each) => each instanceof ReplaySpendChanged);

      expect(spendChanged(finishedBefore)).toEqual([
        new ReplaySpendChanged(
          finishedBefore.id,
          finishedBefore.workspaceId,
          SEARCH,
        ),
      ]);
      expect(spendChanged(unsearched)).toEqual([]);
      expect(
        finishedBefore
          .measure(run(0), measuresOf(1), later(2))
          .measure(run(0), measuresOf(1), later(3))
          .pullEvents()
          .filter((each) => each instanceof ReplaySpendChanged),
      ).toHaveLength(1);
    });

    it('says nothing of the spend of a search replay still dispatching, since its search charges it once it ends', () => {
      const dispatching = reserved(aReplay({ count: 2, searchId: SEARCH }), 1)
        .confirm(run(0), FINGERPRINT, NOW)
        .recordRunEnd(run(0), endOf('cancelled'));

      dispatching.pullEvents();

      expect(
        dispatching
          .measure(run(0), measuresOf(1), later(2))
          .pullEvents()
          .filter((each) => each instanceof ReplaySpendChanged),
      ).toEqual([]);
    });

    it('finishes a checked replay whose usage is unknown once it is judged, saying the change is unknown rather than none, and counting one unpriced run', () => {
      const replay = reserved(
        aReplay({
          count: 1,
          candidate: candidateOf(
            'searched',
            'candidate_checked',
            null,
            'npm test',
          ),
        }),
        1,
      )
        .recordRunEnd(run(0), endOf('completed'))
        .recordReview(run(0), ChangeChecks.of([]), null, NOW)
        .measure(
          run(0),
          EntryMeasures.of({
            ms: null,
            steps: 0,
            errors: null,
            changedLines: null,
            harnessCost: null,
            metered: MeteredUse.NONE,
            runSpent: ModelSpent.of([], 1),
            tokens: {
              input: null,
              output: null,
              cacheRead: null,
              cacheWrite: null,
            },
          }),
          NOW,
        );

      expect(replay.current).toBe('running');

      const judged = replay.recordVerdict(run(0), REFERENCE_MET, NOW);

      expect(judged.current).toBe('finished');
      expect(judged.entries[0]?.reasons.map((each) => each.code)).toEqual([
        'change-unknown',
        'judged',
      ]);
      expect(judged.entries[0]?.pairableFor(judged.scoring)).toBe(false);
      expect(judged.unpricedRuns).toBe(1);
    });

    it('tells a run that asked a person, or was stopped, from one that failed', () => {
      expect(endOf('completed', { asked: true }).ending).toBe('asked');
      expect(endOf('completed', { stopped: true }).ending).toBe('stopped');
      expect(endOf('failed').ending).toBe('failed');
      expect(endOf('exhausted').ending).toBe('failed');
    });

    it('finishes once every entry has a result', () => {
      let replay = reserved(aReplay({ count: 2 }), 2);

      replay = ranToEnd(replay, run(0), 'completed', 1);
      expect(replay.current).toBe('running');

      replay = ranToEnd(replay, run(1), 'failed', 1);
      expect(replay.current).toBe('finished');
      expect(replay.endedAt).not.toBeNull();
      expect(replay.isInProgress).toBe(false);
    });

    it('records each result once', () => {
      const replay = ranToEnd(reserved(aReplay(), 1), run(0), 'completed', 1);

      expect(replay.recordRunEnd(run(0), endOf('failed'))).toBe(replay);
      expect(replay.measure(run(0), measuresOf(9), NOW)).toBe(replay);
    });
  });

  describe('its budget', () => {
    it('charges a run measured before tools were metered by what its harness reported, priced or not', () => {
      const replay = reserved(aReplay({ count: 3, ceiling: 100 }), 3)
        .measure(run(0), premeteredMeasuresOf(1), NOW)
        .measure(run(1), premeteredMeasuresOf(null), NOW)
        .measure(run(2), measuresOf(2), NOW);

      expect(replay.spent.amount).toBeCloseTo(3);
      expect(replay.unpricedRuns).toBe(1);
    });

    it('keeps dispatching while the runs measured before tools were metered cost less than its ceiling', () => {
      const replay = reserved(
        aReplay({ count: 4, ceiling: 6, unpricedRate: 3 }),
        4,
      )
        .measure(run(0), premeteredMeasuresOf(1), NOW)
        .measure(run(1), premeteredMeasuresOf(1), NOW)
        .measure(run(2), measuresOf(1), NOW);

      expect(replay.current).toBe('running');
      expect(replay.unpricedRuns).toBe(0);
      expect(replay.charged.amount).toBeCloseTo(3);
      expect(replay.isDispatching).toBe(true);
    });

    it('keeps a run that truly spent nothing free', () => {
      const replay = reserved(aReplay({ count: 1, ceiling: 100 }), 1).measure(
        run(0),
        EntryMeasures.of({ ...measuresOf(null), runSpent: ModelSpent.none() }),
        NOW,
      );

      expect(replay.unpricedRuns).toBe(0);
      expect(replay.spent.amount).toBe(0);
    });

    it('adds up what its runs cost in the ceiling’s currency only', () => {
      let replay = reserved(aReplay({ count: 3, ceiling: 100 }), 3);

      replay = replay
        .measure(run(0), measuresOf(1.5), NOW)
        .measure(run(1), measuresOf(2, 1, 1, 'EUR'), NOW)
        .measure(run(2), measuresOf(null), NOW);

      expect(replay.spent.equals(Money.of(1.5, 'USD'))).toBe(true);
    });

    it('stops dispatching once it has spent its ceiling, and cancels the runs still queued, while those running finish', () => {
      let replay = reserved(aReplay({ count: 4, ceiling: 2 }), 2)
        .confirm(run(0), FINGERPRINT, NOW)
        .confirm(run(1), FINGERPRINT, NOW);

      replay = ranToEnd(replay, run(0), 'completed', 2.5);

      expect(replay.current).toBe('ceiling-reached');
      expect(replay.entries.map((each) => each.ending)).toEqual([
        'completed',
        null,
        'not-run',
        'not-run',
      ]);
      expect(replay.reserving(slots(2), runIds(), new Date())).toBe(replay);
      expect(replay.pullEvents()).toEqual([
        new ReplayJudgingRequested(
          replay.id,
          replay.workspaceId,
          replay.candidateId,
          run(0),
          RunId.of('original_0'),
        ),
        new ReplayCeilingReached(replay.id, replay.workspaceId, [run(1)]),
        new ReplayEnded(replay.id, replay.workspaceId, null, 'ceiling-reached'),
        new ReplayEntryConcluded(
          replay.id,
          replay.workspaceId,
          replay.setId,
          run(0),
        ),
      ]);
      expect(replay.isInProgress).toBe(true);

      replay = ranToEnd(replay, run(1), 'completed', 1);
      expect(replay.current).toBe('ceiling-reached');
      expect(replay.isInProgress).toBe(false);
    });

    it('stops its runs at the ceiling but what it keeps for judging them (R10-21)', () => {
      let replay = reserved(
        aReplay({ count: 4, ceiling: 4, judgingPart: 2, calibration: false }),
        2,
      )
        .confirm(run(0), FINGERPRINT, NOW)
        .confirm(run(1), FINGERPRINT, NOW);

      replay = ranToEnd(replay, run(0), 'completed', 2.5);

      expect(replay.judgingPart).toEqual(Money.of(2, 'USD'));
      expect(replay.current).toBe('ceiling-reached');
    });

    it('stops once its runs and judging them, with what else shares its ceiling, reach that ceiling (R10-21)', () => {
      const replay = reserved(aReplay({ count: 4, ceiling: 10 }), 2)
        .confirm(run(0), FINGERPRINT, NOW)
        .confirm(run(1), FINGERPRINT, NOW);
      const ceiling = Money.of(30, 'USD');

      expect(replay.spentSoFarAt(Money.of(29.99, 'USD'), ceiling, NOW)).toBe(
        replay,
      );

      const stopped = replay.spentSoFarAt(Money.of(30, 'USD'), ceiling, NOW);

      expect(stopped.current).toBe('ceiling-reached');
      expect(stopped.pullEvents()).toEqual([
        new ReplayCeilingReached(replay.id, replay.workspaceId, [
          run(0),
          run(1),
        ]),
        new ReplayEnded(replay.id, replay.workspaceId, null, 'ceiling-reached'),
      ]);
    });

    it('has its runs cancelled at its ceiling only when its search is wanted no more, and once stopped in any case', () => {
      const going = reserved(aReplay({ count: 4, ceiling: 10 }), 2);
      const over = going.spentSoFarAt(
        Money.of(10, 'USD'),
        Money.of(10, 'USD'),
        NOW,
      );
      const stopped = going.stop(NOW, BY, 'search-ended');
      const cancelledOf = (replay: Replay) =>
        [true, false].map((wantedNoMore) =>
          replay.runsToCancelIn({ wantedNoMore }),
        );
      const both = [run(0), run(1)];

      expect(over.current).toBe('ceiling-reached');
      expect(cancelledOf(going)).toEqual([[], []]);
      expect(cancelledOf(over)).toEqual([both, []]);
      expect(cancelledOf(stopped)).toEqual([both, both]);
      expect(
        cancelledOf(
          over
            .recordRunEnd(run(0), endOf('completed'))
            .measure(run(0), measuresOf(1), NOW),
        ),
      ).toEqual([[run(1)], []]);
    });

    it('keeps a part of its ceiling for judging only outside a search, within the ceiling (R10-21)', () => {
      expect(() => aReplay({ ceiling: 4, judgingPart: 5 })).toThrow(
        InvalidReplayError,
      );
      expect(() =>
        aReplay({
          ceiling: 4,
          judgingPart: 1,
          searchId: SearchId.of('search_1'),
        }),
      ).toThrow(InvalidReplayError);
    });

    it('counts as ran the originals whose runs were queued, though the spend that stopped it arrived before their ends', () => {
      const replay = reserved(aReplay({ count: 4, ceiling: 2 }), 3)
        .confirm(run(0), FINGERPRINT, NOW)
        .confirm(run(1), FINGERPRINT, NOW)
        .measure(run(0), measuresOf(2.5), NOW);

      expect(replay.current).toBe('ceiling-reached');
      expect(replay.entries.every((each) => each.end === null)).toBe(true);
      expect(replay.ranOriginals).toEqual([
        RunId.of('original_0'),
        RunId.of('original_1'),
      ]);
      expect(replay.cancel(run(2), NOW).ranOriginals).toEqual([
        RunId.of('original_0'),
        RunId.of('original_1'),
      ]);
    });
  });

  describe('keeping to its ceiling with runs in flight', () => {
    const afterOneRun = () => {
      const ids = runIds();
      const replay = ranToEnd(
        aReplay({ count: 4, ceiling: 2.5 }).reserving(
          slots(1),
          ids,
          new Date(),
        ),
        run(0),
        'completed',
        1,
      );

      return replay.reserving(slots(2), ids, new Date());
    };

    it('reserves no run that, with those in flight, would cost more than the ceiling at the mean cost of its runs so far', () => {
      const replay = afterOneRun();

      expect(replay.occupying.map((each) => each.run)).toEqual([run(1)]);
      expect(replay.hasWaiting).toBe(true);
    });

    it('reserves the run it held back once a cheaper run brings the mean down', () => {
      const ids = runIds();
      let replay = ranToEnd(
        aReplay({ count: 4, ceiling: 2.5 }).reserving(
          slots(1),
          ids,
          new Date(),
        ),
        run(0),
        'completed',
        1,
      ).reserving(slots(2), ids, new Date());

      replay = ranToEnd(replay, run(1), 'completed', 0.2).reserving(
        slots(2),
        ids,
        new Date(),
      );

      expect(replay.current).toBe('running');
      expect(replay.occupying.map((each) => each.run)).toEqual([
        run(2),
        run(3),
      ]);
    });

    const spending = (
      costs: readonly (number | EntryMeasures | null)[],
      input: { ceiling: number; unpricedRate?: number },
    ) => {
      const ids = runIds();
      const replay = costs.reduce<Replay>(
        (before, cost, at) => {
          const reserved = before.reserving(slots(1), ids, new Date());

          return ranToEnd(reserved, run(at), 'completed', cost);
        },
        aReplay({ count: 9, ...input }),
      );

      return { replay, ids };
    };
    const nextOf = ({ replay, ids }: ReturnType<typeof spending>) =>
      replay.reserving(slots(4), ids, new Date()).occupying.length;

    it('takes the mean cost of the runs with a price alone, as those without one tell nothing of the next', () => {
      const costs = [null, null, null, 5];

      expect(nextOf(spending(costs, { ceiling: 16 }))).toBe(2);
      expect(spending(costs, { ceiling: 9 }).replay.current).toBe(
        'ceiling-reached',
      );
    });

    it('counts what is known of a run with a call nobody could price as spent, but not the run in the mean', () => {
      const inPart = measuresSpending(ModelSpent.of([Money.of(1, 'USD')], 1));

      // 1 + 5 are spent, and one priced run shares them.
      expect(nextOf(spending([inPart, 5], { ceiling: 18 }))).toBe(2);
      // None is priced yet, so 1 is what each costs, as before.
      expect(nextOf(spending([inPart], { ceiling: 3 }))).toBe(2);
      expect(nextOf(spending([inPart], { ceiling: 2 }))).toBe(1);
    });

    it('takes the mean of all its runs where each without a price is charged a rate', () => {
      // 3 + 3 + 3 + 5 of 25 is 3.50 a run.
      expect(
        nextOf(
          spending([null, null, null, 5], { ceiling: 25, unpricedRate: 3 }),
        ),
      ).toBe(3);
      // One that spent nothing shares in it too: 5 of 12 is 2.50 a run.
      expect(
        nextOf(
          spending([measuresSpending(ModelSpent.none()), 5], {
            ceiling: 12,
            unpricedRate: 3,
          }),
        ),
      ).toBe(2);
    });

    it('counts what a run stopped by its runner’s limit cost before any of its runs is priced, as it always did', () => {
      const ids = runIds();
      const limited = aReplay({ count: 9, ceiling: 10 })
        .reserving(slots(1), ids, NOW)
        .confirm(run(0), FINGERPRINT, NOW)
        .recordRunEnd(run(0), endOf('failed', { failure: 'usage-limited' }))
        .measure(run(0), measuresOf(4), later(61_000));
      const replay = ranToEnd(
        limited.reserving(slots(1), ids, NOW),
        run(1),
        'completed',
        null,
      );

      expect(nextOf({ replay, ids })).toBe(1);
    });

    it('replays on under a raised ceiling while it dispatches, and only ever raises it (R11-P3-15)', () => {
      const ran = ranToEnd(
        aReplay({ count: 3, ceiling: 100 }).reserving(
          slots(1),
          runIds(),
          new Date(),
        ),
        run(0),
        'completed',
        1,
      );
      const stored = Replay.rehydrate({
        ...stateOf(ran),
        ceiling: Money.ceiling(1.5, 'USD'),
      });
      const raised = stored.raisedTo(Money.of(10, 'USD'));

      expect(raised.ceiling).toEqual(Money.of(10, 'USD'));
      expect(raised.ceilingReachedAt(NOW).current).toBe('running');
      expect(stored.raisedTo(Money.of(1, 'USD'))).toBe(stored);
      expect(stored.raisedTo(Money.of(10, 'EUR'))).toBe(stored);
      expect(
        stored.ceilingReachedAt(NOW).raisedTo(Money.of(10, 'USD')).ceiling,
      ).toEqual(Money.ceiling(1.5, 'USD'));
    });

    it('ends at its ceiling when asked, though no run changed, once a stored replay has nothing in flight and no run fits', () => {
      const ran = ranToEnd(
        aReplay({ count: 3, ceiling: 100 }).reserving(
          slots(1),
          runIds(),
          new Date(),
        ),
        run(0),
        'completed',
        1,
      );
      const stored = Replay.rehydrate({
        ...stateOf(ran),
        ceiling: Money.ceiling(1.5, 'USD'),
      });

      expect(stored.reserving(slots(2), runIds(), new Date())).toBe(stored);
      expect(stored.ceilingReachedAt(NOW).current).toBe('ceiling-reached');
      expect(ran.ceilingReachedAt(NOW)).toBe(ran);
    });

    it('ends at its ceiling, cancelling nothing, once no further run fits under it', () => {
      const replay = ranToEnd(afterOneRun(), run(1), 'completed', 1);

      expect(replay.current).toBe('ceiling-reached');
      expect(replay.spent.amount).toBe(2);
      expect(replay.entries.map((each) => each.ending)).toEqual([
        'completed',
        'completed',
        'not-run',
        'not-run',
      ]);
      expect(replay.pullEvents()).toContainEqual(
        new ReplayCeilingReached(replay.id, replay.workspaceId, []),
      );
    });
  });

  describe('reaching its ceiling with nothing left to run', () => {
    const passed = ChangeChecks.of([
      {
        repository: 'api',
        state: 'passed',
        skip: null,
        failedAt: [],
        spent: ModelSpent.of([], 0),
      },
    ]);

    it('finishes once the verdict of its last run comes, though that run spent the whole ceiling', () => {
      const judging = reserved(aReplay({ count: 1, ceiling: 1 }), 1)
        .confirm(run(0), FINGERPRINT, NOW)
        .recordRunEnd(run(0), endOf('completed'))
        .recordReview(run(0), passed, null, later(60_000))
        .measure(run(0), measuresOf(1), later(61_000));

      expect(judging.current).toBe('running');
      expect(judging.entries[0]?.judging?.pending).toBe(true);

      const judged = judging.recordVerdict(
        run(0),
        REFERENCE_MET,
        later(62_000),
      );

      expect(judged.current).toBe('finished');
      expect(judged.entries[0]?.succeeded).toBe(true);
    });
  });

  describe('stopping', () => {
    it('runs nothing more, and requests its runs in flight to be stopped', () => {
      const replay = reserved(aReplay({ count: 3 }), 2)
        .confirm(run(0), FINGERPRINT, NOW)
        .stop(later(1), BY, 'search-ended');

      expect(replay.current).toBe('stopped');
      expect(replay.entries.map((each) => each.ending)).toEqual([
        null,
        null,
        'not-run',
      ]);
      expect(replay.occupying).toHaveLength(2);
      expect(replay.cancel(run(1), NOW).occupying).toHaveLength(1);
      expect(replay.cancel(run(0), NOW).occupying).toHaveLength(2);
      expect(replay.pullEvents()).toEqual([
        new ReplayStopped(replay.id, replay.workspaceId, replay.teamId, [
          run(0),
          run(1),
        ]),
        new ReplayEnded(replay.id, replay.workspaceId, null, 'stopped'),
        stopRequested(replay),
      ]);
    });

    it('still records what its stopped runs did', () => {
      const replay = ranToEnd(
        reserved(aReplay({ count: 1 }), 1).stop(later(1), BY, 'search-ended'),
        run(0),
        'completed',
        1,
      );

      expect(replay.current).toBe('stopped');
      expect(replay.entries[0]?.ending).toBe('completed');
    });

    it('cannot be stopped once it has ended', () => {
      const finished = ranToEnd(
        reserved(aReplay({ count: 1 }), 1),
        run(0),
        'completed',
        1,
      );

      expect(() => finished.stop(NOW, BY, 'search-ended')).toThrow(
        ReplayEndedError,
      );
    });

    it('is stopped once, though its runs are still stopping', () => {
      const stopping = reserved(aReplay({ count: 1 }), 1)
        .confirm(run(0), FINGERPRINT, NOW)
        .stop(NOW, BY, 'search-ended');

      expect(stopping.isInProgress).toBe(true);
      expect(() => stopping.stop(NOW, BY, 'search-ended')).toThrow(
        ReplayEndedError,
      );
    });

    it('lets go of its set only once its last stopped run ended (DOP-46)', () => {
      const stopping = reserved(aReplay({ count: 1 }), 1)
        .confirm(run(0), FINGERPRINT, NOW)
        .stop(NOW, BY, 'search-ended');
      const released = new ReplayLetGoOfSet(
        stopping.id,
        stopping.workspaceId,
        stopping.station.lineId,
        stopping.station.stationId,
      );

      expect(stopping.pullEvents()).not.toContainEqual(released);

      const ended = ranToEnd(stopping, run(0), 'completed', 1);

      expect(ended.isInProgress).toBe(false);
      expect(
        ended.pullEvents().filter((each) => each instanceof ReplayLetGoOfSet),
      ).toEqual([released]);
    });

    it('lets go of its set at once when stopped with no run in flight (DOP-46)', () => {
      const stopped = aReplay({ count: 1 }).stop(NOW, BY, 'search-ended');

      expect(stopped.pullEvents()).toContainEqual(
        new ReplayLetGoOfSet(
          stopped.id,
          stopped.workspaceId,
          stopped.station.lineId,
          stopped.station.stationId,
        ),
      );
    });

    it('may be stopped once it reached its ceiling, staying ceiling-reached and stopping the runs still running', () => {
      const over = ranToEnd(
        reserved(aReplay({ count: 3, ceiling: 1 }), 2).confirm(
          run(1),
          FINGERPRINT,
          NOW,
        ),
        run(0),
        'completed',
        2,
      );
      over.pullEvents();

      const stopped = over.stop(NOW, BY, 'search-ended');

      expect(stopped.current).toBe('ceiling-reached');
      expect(stopped.stoppedAt).toEqual(NOW);
      expect(() => stopped.stop(NOW, BY, 'search-ended')).toThrow(
        ReplayEndedError,
      );
      expect(stopped.pullEvents()).toEqual([
        new ReplayStopped(stopped.id, stopped.workspaceId, stopped.teamId, [
          run(1),
        ]),
        stopRequested(stopped),
      ]);
    });
  });

  describe('scoring', () => {
    const judging = () =>
      reserved(
        aReplay({
          count: 1,
          candidate: candidateOf('searched', 'candidate_judged', JUDGE),
        }),
        1,
      );
    const passed = ChangeChecks.of([
      {
        repository: 'api',
        state: 'passed',
        skip: null,
        failedAt: [],
        spent: ModelSpent.of([], 0),
      },
    ]);
    const generating = ChangeChecks.of([
      {
        repository: 'api',
        state: 'generating',
        skip: null,
        failedAt: [],
        spent: ModelSpent.of([], 0),
      },
    ]);
    const done = (replay: Replay) =>
      replay
        .confirm(run(0), FINGERPRINT, NOW)
        .recordRunEnd(run(0), endOf('completed'))
        .measure(run(0), measuresOf(1), later(61_000));

    it('answered the handover question only where each verdict says which question it answered (R10)', () => {
      const judgedWith = (verdict: JudgeVerdict) =>
        done(judging())
          .recordReview(run(0), passed, null, later(62_000))
          .recordVerdict(run(0), verdict, later(63_000));
      const asked = JudgeVerdict.of({
        reference: true,
        claimResults: [true],
        claims: ['It names a risk.'],
        passThreshold: 1,
        model: 'judge/model',
        reasons: [],
        guidance: null,
        question: 'handover',
      });
      const before = JudgeVerdict.of({ ...asked, question: null });

      expect(judgedWith(asked).answered(setAsking('handover'))).toBe(true);
      expect(judgedWith(before).answered(setAsking('handover'))).toBe(false);
      expect(judgedWith(before).answered(setAsking('change'))).toBe(true);
      expect(judging().answered(setAsking('handover'))).toBe(true);
    });

    it('did not answer a set that now asks another question of a run than its verdict answered, as a review once judged on its branch’s change', () => {
      const judgedOn = (question: 'change' | 'handover') =>
        done(judging())
          .recordReview(run(0), passed, null, later(62_000))
          .recordVerdict(
            run(0),
            JudgeVerdict.of({
              reference: true,
              claimResults: [true],
              claims: ['It names a risk.'],
              passThreshold: 1,
              model: 'judge/model',
              reasons: [],
              guidance: null,
              question,
            }),
            later(63_000),
          );

      expect(judgedOn('change').answered(setAsking('handover'))).toBe(false);
      expect(judgedOn('handover').answered(setAsking('change'))).toBe(false);
      expect(judgedOn('change').answered(setAsking('change'))).toBe(true);
      // A run the set no longer pins, or pinned before it kept questions, asks nothing to compare with.
      expect(
        judgedOn('change').answered({
          referenceQuestion: 'handover',
          referenceOf: () => undefined,
        }),
      ).toBe(true);
    });

    it('does not finish while its checks are still to come', () => {
      const replay = done(reserved(aReplay({ count: 1 }), 1)).recordReview(
        run(0),
        generating,
        null,
        later(62_000),
      );

      expect(replay.current).toBe('running');
      expect(
        replay
          .recordReview(run(0), passed, null, later(63_000))
          .recordVerdict(run(0), REFERENCE_MET, later(64_000)).current,
      ).toBe('finished');
    });

    it('goes back to waiting when its checks run again while the replay runs, and once it ended keeps what they found', () => {
      const checking = ChangeChecks.checking();
      const two = done(reserved(aReplay({ count: 2 }), 2))
        .recordReview(run(0), passed, null, later(62_000))
        .recordVerdict(run(0), REFERENCE_MET, later(63_000));

      expect(two.entries[0]?.succeeded).toBe(true);
      expect(
        two.recordReview(run(0), checking, null, later(64_000)).entries[0]
          ?.succeeded,
      ).toBeNull();

      const ended = done(reserved(aReplay({ count: 1 }), 1))
        .recordReview(run(0), passed, null, later(62_000))
        .recordVerdict(run(0), REFERENCE_MET, later(63_000));

      ended.pullEvents();
      const late = ended
        .recordReview(run(0), checking, null, later(64_000))
        .recordReview(run(0), passed, null, later(65_000));

      expect(ended.current).toBe('finished');
      expect(late.outcome().entries[0]).toMatchObject({
        succeeded: true,
        concluded: true,
      });
      expect(late.pullEvents()).toEqual([]);
    });

    it('still takes a late result that says passed or failed once the replay ended', () => {
      const failed = ChangeChecks.rehydrate({
        state: 'failed',
        failedAt: ['tests'],
        why: null,
      });
      const ended = done(reserved(aReplay({ count: 1 }), 1))
        .recordReview(run(0), passed, null, later(62_000))
        .recordVerdict(run(0), REFERENCE_MET, later(63_000));
      const refuted = ended.recordReview(run(0), failed, null, later(64_000));

      expect(ended.current).toBe('finished');
      expect(refuted.entries[0]?.checks?.state).toBe('failed');
      expect(refuted.entries[0]?.succeeded).toBe(false);
      expect(
        refuted.recordReview(run(0), passed, null, later(65_000)).entries[0]
          ?.succeeded,
      ).toBe(true);
    });

    it('requests judging once its change stack is complete, once, then finishes on the verdict', () => {
      const generated = done(judging()).recordReview(
        run(0),
        generating,
        null,
        later(62_000),
      );
      generated.pullEvents();

      expect(generated.entries[0]?.judging).toBeNull();

      const reviewed = generated.recordReview(
        run(0),
        passed,
        null,
        later(63_000),
      );
      const wanted = reviewed.pullEvents();

      expect(wanted).toEqual([
        new ReplayJudgingRequested(
          reviewed.id,
          reviewed.workspaceId,
          reviewed.candidateId,
          run(0),
          RunId.of('original_0'),
        ),
      ]);
      expect(reviewed.current).toBe('running');
      expect(
        reviewed.recordReview(run(0), passed, null, later(64_000)).pullEvents(),
      ).toEqual([]);

      const judged = reviewed.recordVerdict(
        run(0),
        JudgeVerdict.of({
          claimResults: [true],
          claims: ['It drains.'],
          passThreshold: 1,
          model: 'judge/model',
          reference: true,
          reasons: [],
          guidance: null,
        }),
        later(65_000),
      );

      expect(judged.current).toBe('finished');
      expect(judged.entries[0]?.succeeded).toBe(true);
    });

    it('finishes, unscored, when its judge could not judge, rather than waiting for ever', () => {
      const replay = done(judging())
        .recordReview(run(0), passed, null, later(62_000))
        .recordJudgingFailure(run(0), 'interrupted', later(63_000), BY);

      expect(replay.current).toBe('finished');
      expect(replay.entries[0]?.succeeded).toBeNull();
      expect(replay.entries[0]?.reasons.map((each) => each.code)).toEqual([
        'unjudged',
      ]);
    });

    it('leaves a run that left no change stack unscored where its candidate checks changes, and finishes', () => {
      const checking = reserved(
        aReplay({
          count: 1,
          candidate: candidateOf(
            'searched',
            'candidate_checked',
            null,
            'npm test',
          ),
        }),
        1,
      );
      const replay = done(checking)
        .recordReview(run(0), ChangeChecks.of([]), null, later(62_000))
        .recordVerdict(run(0), REFERENCE_MET, later(63_000));

      expect(checking.checked).toBe(true);
      expect(replay.current).toBe('finished');
      expect(replay.entries[0]?.succeeded).toBeNull();
      expect(replay.entries[0]?.reasons.map((each) => each.code)).toEqual([
        'no-change-stack',
        'judged',
      ]);
    });

    it('requests no more judging once stopped, leaving such entries unscored', () => {
      const stopped = done(judging())
        .recordReview(run(0), generating, null, later(62_000))
        .stop(later(62_500), BY, 'search-ended');
      stopped.pullEvents();

      const reviewed = stopped.recordReview(
        run(0),
        passed,
        null,
        later(63_000),
      );

      expect(reviewed.pullEvents().map((each) => each.kind)).not.toContain(
        'replay.judging-requested',
      );
      expect(reviewed.entries[0]?.judging?.unjudged).toBe(
        'stopped-before-judging',
      );
      expect(reviewed.entries[0]?.succeeded).toBeNull();
    });

    it('spends what drafting its change cost against its ceiling, and nothing for judging it', () => {
      const replay = done(judging())
        .recordReview(
          run(0),
          passed,
          ModelSpent.of([Money.of(0.25, 'USD')], 0),
          later(62_000),
        )
        .recordVerdict(
          run(0),
          JudgeVerdict.of({
            claimResults: [true],
            claims: ['It drains.'],
            passThreshold: 1,
            model: 'judge/model',
            reference: true,
            reasons: [],
            guidance: null,
          }),
          later(63_000),
        );

      expect(replay.spent.amount).toBeCloseTo(1.25);
      expect(replay.charged.amount).toBeCloseTo(1.25);
    });

    it('reaches its ceiling on what drafting cost too', () => {
      const replay = reserved(
        aReplay({
          count: 2,
          ceiling: 1.5,
          candidate: candidateOf('searched', 'candidate_judged', JUDGE),
        }),
        1,
      )
        .confirm(run(0), FINGERPRINT, NOW)
        .recordRunEnd(run(0), endOf('completed'))
        .measure(run(0), measuresOf(1), later(61_000))
        .recordReview(
          run(0),
          passed,
          ModelSpent.of([Money.of(0.6, 'USD')], 0),
          later(62_000),
        );

      expect(replay.current).toBe('ceiling-reached');
    });

    describe('marking the pattern claim of its search', () => {
      const CLAIM =
        'The run does the work without the mistake people corrected.';
      const claimMarked = (met: boolean, inapplicable = false) =>
        JudgeVerdict.of({
          reference: true,
          claimResults: [met],
          claims: [CLAIM],
          inapplicable: inapplicable ? [0] : [],
          passThreshold: 1,
          model: 'judge/model',
          reasons: [],
          guidance: null,
        });
      const searched = (claimMarks: ClaimMarks = TWO_CLAIM_MARKS) =>
        done(
          reserved(
            aReplay({
              count: 1,
              candidate: candidateOf('searched', 'candidate_judged', JUDGE),
              searchId: SEARCH_ID,
              patternClaim: CLAIM,
              claimMarks,
            }),
            1,
          ),
        ).recordReview(run(0), passed, null, later(62_000));

      it('asks for one mark with the run’s judging, reads the run on it alone, and concludes the run once it is in (R11-P1-78)', () => {
        const judged = searched(ONE_CLAIM_MARK).recordVerdict(
          run(0),
          REFERENCE_MET,
          later(63_000),
        );

        expect(judged.claimMarks).toBe(1);
        expect(
          judged.entries[0]?.claimJudgings.map((each) => each.pending),
        ).toEqual([true]);
        expect(judged.current).toBe('running');

        const marked = (verdict: JudgeVerdict | null) => {
          const once = verdict
            ? judged.recordClaimMark(run(0), 0, verdict, later(64_000))
            : judged.recordClaimMarkFailure(
                run(0),
                0,
                'stopped-before-judging',
                later(64_000),
              );

          return [once.current, once.outcome().entries[0]?.claimShown];
        };

        expect(marked(claimMarked(false))).toEqual(['finished', true]);
        expect(marked(claimMarked(true))).toEqual(['finished', false]);
        expect(marked(claimMarked(false, true))).toEqual(['finished', false]);
        expect(marked(null)).toEqual(['finished', null]);
        expect(
          judged.recordClaimMark(run(0), 1, claimMarked(true), later(64_000))
            .entries[0]?.claimMarking,
        ).toBe(true);
      });

      it('keeps reading a search that asked two marks before R11-P1-78 on both, never on one', () => {
        const rehydrated = Replay.rehydrate(
          stateOf(
            searched().recordVerdict(run(0), REFERENCE_MET, later(63_000)),
          ),
        );

        expect(rehydrated.claimMarks).toBe(2);
        expect(
          rehydrated.entries[0]?.claimJudgings.map((each) => each.pending),
        ).toEqual([true, true]);
        expect(() =>
          Replay.rehydrate({
            ...stateOf(searched()),
            claimMarks: null,
          }),
        ).toThrow(InconsistentStateError);
        expect(() =>
          Replay.rehydrate({
            ...stateOf(
              searched().recordVerdict(run(0), REFERENCE_MET, later(63_000)),
            ),
            claimMarks: ONE_CLAIM_MARK,
          }),
        ).toThrow(InconsistentStateError);
      });

      it('asks for two marks with the run’s judging on a search that asked two, and concludes the run only once both are in', () => {
        const judged = searched().recordVerdict(
          run(0),
          REFERENCE_MET,
          later(63_000),
        );

        expect(judged.patternClaim).toBe(CLAIM);
        expect(
          judged.entries[0]?.claimJudgings.map((each) => each.pending),
        ).toEqual([true, true]);
        expect(judged.current).toBe('running');

        const once = judged.recordClaimMark(
          run(0),
          0,
          claimMarked(false),
          later(64_000),
        );

        expect(once.current).toBe('running');
        expect(once.outcome().entries[0]?.claimShown).toBeNull();

        once.pullEvents();
        const twice = once.recordClaimMark(
          run(0),
          1,
          claimMarked(false),
          later(65_000),
        );

        expect(twice.current).toBe('finished');
        expect(twice.entries[0]?.succeeded).toBe(true);
        expect(twice.outcome().entries[0]?.claimShown).toBe(true);
        expect(
          twice
            .pullEvents()
            .some((each) => each instanceof ReplayEntryConcluded),
        ).toBe(true);
      });

      it('reads a run as clear when both marks meet the claim or find it does not apply, and as telling nothing when they disagree or one failed', () => {
        const markedAs = (
          first: JudgeVerdict | null,
          second: JudgeVerdict | null,
        ) => {
          const judged = searched().recordVerdict(
            run(0),
            REFERENCE_MET,
            later(63_000),
          );
          const once = first
            ? judged.recordClaimMark(run(0), 0, first, later(64_000))
            : judged.recordClaimMarkFailure(
                run(0),
                0,
                'ungrounded',
                later(64_000),
              );
          const twice = second
            ? once.recordClaimMark(run(0), 1, second, later(65_000))
            : once.recordClaimMarkFailure(
                run(0),
                1,
                'ungrounded',
                later(65_000),
              );

          return [twice.current, twice.outcome().entries[0]?.claimShown];
        };

        expect(markedAs(claimMarked(true), claimMarked(false, true))).toEqual([
          'finished',
          false,
        ]);
        expect(markedAs(claimMarked(true), claimMarked(false))).toEqual([
          'finished',
          null,
        ]);
        expect(markedAs(null, claimMarked(false))).toEqual(['finished', null]);
      });

      it('reads a run whose second mark stopped at the ceiling as telling nothing, not as a miss of the claim (R11-P1-78)', () => {
        const once = searched()
          .recordVerdict(run(0), REFERENCE_MET, later(63_000))
          .recordClaimMark(run(0), 0, claimMarked(false), later(64_000));
        const stopped = once.recordClaimMarkFailure(
          run(0),
          1,
          'stopped-before-judging',
          later(65_000),
        );

        expect(stopped.entries[0]?.claimJudgings).toHaveLength(2);
        expect(stopped.entries[0]?.claimMarking).toBe(false);
        expect(stopped.outcome().entries[0]?.claimShown).toBeNull();
      });

      it('reads a run on its mark whether or not judging the run failed, whichever comes first', () => {
        const judging = searched(ONE_CLAIM_MARK);
        const failing = (replay: Replay) =>
          replay.recordJudgingFailure(run(0), 'ungrounded', later(64_000), BY);

        for (const [met, shown] of [
          [true, false],
          [false, true],
        ] as const) {
          const marking = (replay: Replay) =>
            replay.recordClaimMark(run(0), 0, claimMarked(met), later(64_000));

          for (const replay of [
            failing(marking(judging)),
            marking(failing(judging)),
          ]) {
            expect(replay.current).toBe('finished');
            expect(replay.outcome().entries[0]).toMatchObject({
              succeeded: null,
              claimShown: shown,
            });
          }
        }
        expect(failing(judging).current).toBe('running');
      });

      it('reads a run whose mark failed as well as telling nothing, whichever failed first', () => {
        const judging = searched(ONE_CLAIM_MARK);
        const failing = (replay: Replay) =>
          replay.recordJudgingFailure(run(0), 'ungrounded', later(64_000), BY);
        const unmarked = (replay: Replay) =>
          replay.recordClaimMarkFailure(run(0), 0, 'errored', later(64_000));

        for (const replay of [
          failing(unmarked(judging)),
          unmarked(failing(judging)),
        ]) {
          expect(replay.current).toBe('finished');
          expect(replay.outcome().entries[0]?.claimShown).toBeNull();
        }
      });

      it('still ends the marks of a replay that stopped as its judge had no credits', () => {
        const stopped = searched(ONE_CLAIM_MARK).recordJudgingFailure(
          run(0),
          'insufficient-credits',
          later(64_000),
          BY,
        );
        const ended = stopped.recordClaimMarkFailure(
          run(0),
          0,
          'stopped-before-judging',
          later(65_000),
        );

        expect(stopped.wasStopped).toBe(true);
        expect(ended.outcome().entries[0]).toMatchObject({
          concluded: true,
          claimShown: null,
          claimMarking: false,
        });
      });

      it('fails the marks with a judging that was never asked for, so the run concludes without waiting for them', () => {
        const failed = searched().recordJudgingNotAsked(
          run(0),
          'no-reference',
          later(63_000),
        );

        expect(
          failed.entries[0]?.claimJudgings.map((each) => each.unjudged),
        ).toEqual(['no-reference', 'no-reference']);
        expect(failed.entries[0]?.concludedFor(failed.scoring)).toBe(true);
      });

      it('marks a pattern claim only as part of a search', () => {
        expect(() => aReplay({ patternClaim: CLAIM })).toThrow(
          InvalidReplayError,
        );
        expect(() =>
          Replay.rehydrate({
            ...stateOf(aReplay({ count: 1 })),
            patternClaim: CLAIM,
          }),
        ).toThrow(InconsistentStateError);
        expect(searched().entries[0]?.claimJudgings).toHaveLength(2);
        expect(
          reserved(aReplay({ count: 1, searchId: SEARCH_ID }), 1).patternClaim,
        ).toBeNull();
        expect(
          reserved(aReplay({ count: 1, searchId: SEARCH_ID }), 1).claimMarks,
        ).toBeNull();
      });
    });

    it('requests no judging for a run that failed, which has failed already', () => {
      const replay = judging()
        .confirm(run(0), FINGERPRINT, NOW)
        .recordRunEnd(run(0), endOf('failed'))
        .recordReview(run(0), ChangeChecks.of([]), null, later(62_000))
        .measure(run(0), measuresOf(1), later(63_000));

      expect(replay.pullEvents().map((each) => each.kind)).not.toContain(
        'replay.judging-requested',
      );
      expect(replay.current).toBe('finished');
      expect(replay.entries[0]?.succeeded).toBe(false);
    });
  });

  describe('saying it ended', () => {
    const endedEvents = (replay: Replay) =>
      replay.pullEvents().filter((each) => each instanceof ReplayEnded);

    it('says it finished once, for its search', () => {
      let replay = reserved(aReplay({ count: 2, searchId: SEARCH }), 2);

      replay = ranToEnd(replay, run(0), 'completed', 1);
      expect(endedEvents(replay)).toEqual([]);

      replay = ranToEnd(replay, run(1), 'completed', 1);
      expect(endedEvents(replay)).toEqual([
        new ReplayEnded(replay.id, replay.workspaceId, SEARCH, 'finished'),
      ]);
      expect(() => replay.stop(NOW, BY, 'search-ended')).toThrow(
        ReplayEndedError,
      );
      expect(endedEvents(replay.delete())).toEqual([]);
    });

    it('says it reached its ceiling once, and not again when stopped or deleted after', () => {
      let replay = reserved(aReplay({ count: 3, ceiling: 1 }), 2).confirm(
        run(1),
        FINGERPRINT,
        NOW,
      );

      replay = ranToEnd(replay, run(0), 'completed', 2);
      expect(endedEvents(replay)).toEqual([
        new ReplayEnded(replay.id, replay.workspaceId, null, 'ceiling-reached'),
      ]);

      replay = ranToEnd(replay, run(1), 'completed', 1);
      expect(endedEvents(replay)).toEqual([]);
      expect(endedEvents(replay.delete())).toEqual([]);
    });

    it('says it was stopped once, though its stopped runs end later', () => {
      let replay = reserved(aReplay({ count: 2 }), 1)
        .confirm(run(0), FINGERPRINT, NOW)
        .stop(NOW, BY, 'search-ended');

      expect(endedEvents(replay)).toEqual([
        new ReplayEnded(replay.id, replay.workspaceId, null, 'stopped'),
      ]);

      replay = ranToEnd(replay, run(0), 'completed', 1);
      expect(endedEvents(replay)).toEqual([]);
      expect(endedEvents(replay.delete())).toEqual([]);
    });

    it('says it was deleted when deleted while dispatching', () => {
      const replay = aReplay();

      expect(endedEvents(replay.delete())).toEqual([
        new ReplayEnded(replay.id, replay.workspaceId, null, 'deleted'),
      ]);
    });
  });

  describe('replaying some of its set', () => {
    it('replays only the runs it received, in its set’s order', () => {
      const replay = aReplay({
        count: 5,
        runSubset: [RunId.of('original_3'), RunId.of('original_1')],
        searchId: SEARCH,
      });

      expect(replay.originals.map((each) => each.value)).toEqual([
        'original_1',
        'original_3',
      ]);
      expect(replay.entries.map((each) => each.position)).toEqual([0, 1]);
      expect(replay.runSubset?.map((each) => each.value)).toEqual([
        'original_3',
        'original_1',
      ]);
      expect(replay.searchId).toEqual(SEARCH);
    });

    it.each([
      ['none', []],
      ['one its set never contained', ['original_0', 'elsewhere']],
      ['one twice', ['original_0', 'original_0']],
    ])('does not replay %s', (_, runSubset) => {
      expect(() =>
        aReplay({
          count: 3,
          runSubset: runSubset.map((each) => RunId.of(each)),
        }),
      ).toThrow(InvalidReplayError);
    });

    it('replays its whole set when it is or wants a baseline', () => {
      expect(() =>
        aReplay({
          count: 3,
          candidate: candidateOf('live'),
          baseline: true,
          runSubset: [RunId.of('original_0')],
        }),
      ).toThrow(InvalidReplayError);
      expect(() =>
        Replay.start({
          judge: A_TEAM_JUDGE,
          id: ReplayId.of('replay_1'),
          set: aSet(3).snapshot,
          candidate: candidateOf('searched').asReplayed,
          baseline: false,
          ceiling: Money.ceiling(10, 'USD'),
          at: NOW,
          by: BY,
          wanting: {
            id: ReplayId.of('replay_baseline'),
            candidate: candidateOf('live').asReplayed,
            ceiling: Money.ceiling(10, 'USD'),
            repeats: 1,
          },
          runSubset: [RunId.of('original_0')],
        }),
      ).toThrow(InvalidReplayError);
    });

    it('adds up what only some of its runs spent', () => {
      let replay = reserved(aReplay({ count: 3, ceiling: 100 }), 3);

      replay = ranToEnd(replay, run(0), 'completed', 1);
      replay = ranToEnd(replay, run(1), 'completed', 2);

      expect(replay.spent.amount).toBe(3);
      expect(
        replay.outcome().spendAmong([RunId.of('original_1')]).spent.amount,
      ).toBe(2);
      expect(
        replay
          .outcome()
          .spendAmong([RunId.of('original_0'), RunId.of('original_2')]).spent
          .amount,
      ).toBe(1);
    });
  });

  describe('probing its set', () => {
    const live = candidateOf(
      'live',
      'candidate_calibration',
      JUDGE,
      'npm test',
    );
    const checksOf = (state: 'generating' | 'checking' | 'passed' | 'failed') =>
      ChangeChecks.of([
        {
          repository: 'api',
          state,
          skip: null,
          failedAt: state === 'failed' ? ['the whole change'] : [],
          spent: ModelSpent.of([], 0),
        },
      ]);
    const verdictOf = (passes: boolean) =>
      JudgeVerdict.of({
        claimResults: [passes],
        claims: ['It drains.'],
        passThreshold: 1,
        model: 'judge/model',
        reference: true,
        reasons: [],
        guidance: null,
      });
    const judgedRun = (
      replay: Replay,
      at: number,
      checks: ChangeChecks,
      passes: boolean,
    ) =>
      replay
        .confirm(run(at), FINGERPRINT, NOW)
        .recordRunEnd(run(at), endOf('completed'))
        .measure(run(at), measuresOf(1), later(61_000))
        .recordReview(run(at), checks, null, later(62_000))
        .recordVerdict(run(at), verdictOf(passes), later(63_000));
    const calibrated = (searchId: SearchId | null = null) => {
      const reservedCalibration = reserved(
        aReplay({
          ...(searchId === null ? {} : { searchId }),
          count: 1,
          repeats: 2,
          candidate: live,
          calibration: true,
        }),
        2,
      );

      return judgedRun(
        judgedRun(reservedCalibration, 0, checksOf('passed'), true),
        1,
        checksOf('failed'),
        false,
      );
    };

    it('replays only the live config as a calibration, every run more than once, inside a search as its seed or outside one', () => {
      expect(
        aReplay({ candidate: live, repeats: 3, calibration: true }).calibration,
      ).toBe(true);
      expect(() =>
        aReplay({
          candidate: candidateOf('searched'),
          repeats: 3,
          calibration: true,
        }),
      ).toThrow(InvalidReplayError);
      expect(() => aReplay({ candidate: live, calibration: true })).toThrow(
        InvalidReplayError,
      );
      expect(() =>
        aReplay({
          candidate: live,
          repeats: 3,
          calibration: true,
          runSubset: [RunId.of('original_0')],
        }),
      ).toThrow(InvalidReplayError);
      expect(
        aReplay({
          candidate: live,
          repeats: 3,
          calibration: true,
          searchId: SEARCH,
        }).calibration,
      ).toBe(true);
      expect(aReplay({ candidate: live, repeats: 3 }).calibration).toBe(false);
    });

    it('once finished, requests a second judging of every judged run and a second check of every run whose check passed or failed', () => {
      const replay = calibrated();
      const events = replay.pullEvents();

      expect(replay.current).toBe('finished');
      expect(events.filter((each) => each instanceof ReplayEnded)).toHaveLength(
        1,
      );
      expect(
        events.filter(
          (each) =>
            each instanceof ReplayRejudgingRequested ||
            each instanceof ReplayRecheckRequested,
        ),
      ).toEqual([
        new ReplayRejudgingRequested(replay.id, replay.workspaceId, run(0)),
        new ReplayRecheckRequested(replay.id, replay.workspaceId, run(0)),
        new ReplayRejudgingRequested(replay.id, replay.workspaceId, run(1)),
        new ReplayRecheckRequested(replay.id, replay.workspaceId, run(1)),
      ]);
      expect(
        replay.entries.map((each) => [
          each.secondJudging?.pending,
          each.recheck?.state,
        ]),
      ).toEqual([
        [true, 'checking'],
        [true, 'checking'],
      ]);
    });

    it('records the second verdicts and rechecks beside the first, and says where they agree', () => {
      const replay = calibrated();
      const spentBefore = replay.spent.amount;
      const answered = replay
        .recordRejudgment(run(0), verdictOf(true))
        .recordRejudgment(run(1), verdictOf(true))
        .recheck(run(0), checksOf('passed'))
        .recheck(run(1), checksOf('passed'));

      expect(answered.current).toBe('finished');
      expect(answered.entries.map((each) => each.judgeAgreed)).toEqual([
        true,
        false,
      ]);
      expect(answered.entries.map((each) => each.checksFlipped)).toEqual([
        false,
        true,
      ]);
      expect(answered.entries.map((each) => each.succeeded)).toEqual([
        true,
        false,
      ]);
      expect(answered.spent.amount).toBeCloseTo(spentBefore);
      expect(answered.charged.amount).toBeCloseTo(spentBefore);
      expect(
        answered.recordRejudgment(run(0), verdictOf(false)).entries[0]
          ?.judgeAgreed,
      ).toBe(true);
    });

    it('keeps the first checks of a run whose recheck was asked for, whatever a late review says, so the replay still loads', () => {
      const replay = calibrated();

      for (const state of ['generating', 'checking', 'failed'] as const) {
        const late = replay.recordReview(
          run(0),
          checksOf(state),
          null,
          later(90_000),
        );

        expect(late.entries[0]?.checks?.state).toBe('passed');
        expect(late.entries[0]?.succeeded).toBe(true);
      }
    });

    it('counts what a late review says generating the change cost, though the first checks stay', () => {
      const replay = calibrated();
      const late = replay.recordReview(
        run(0),
        checksOf('checking'),
        ModelSpent.of([Money.of(5, 'USD')], 0),
        later(90_000),
      );

      expect(late.entries[0]?.checks?.state).toBe('passed');
      expect(late.charged.amount - replay.charged.amount).toBeCloseTo(5);
    });

    it('tells its search what a late review added, also once a recheck was asked for', () => {
      const replay = calibrated(SEARCH);

      replay.pullEvents();
      const late = replay.recordReview(
        run(0),
        checksOf('checking'),
        ModelSpent.of([Money.of(5, 'USD')], 0),
        later(90_000),
      );

      expect(
        late.pullEvents().filter((each) => each instanceof ReplaySpendChanged),
      ).toHaveLength(1);
    });

    it('notes a second judging that failed, and a recheck still under way, without agreeing or flipping', () => {
      const replay = calibrated()
        .recordRejudgingFailure(run(0), 'interrupted')
        .recheck(run(0), ChangeChecks.checking());

      expect(replay.entries[0]?.secondJudging?.unjudged).toBe('interrupted');
      expect(replay.entries[0]?.judgeAgreed).toBeNull();
      expect(replay.entries[0]?.checksFlipped).toBeNull();
    });

    it('requests nothing again of a replay that is no calibration', () => {
      const plain = judgedRun(
        reserved(aReplay({ count: 1, candidate: live }), 1),
        0,
        checksOf('passed'),
        true,
      );

      expect(plain.current).toBe('finished');
      expect(
        plain
          .pullEvents()
          .filter(
            (each) =>
              each instanceof ReplayRejudgingRequested ||
              each instanceof ReplayRecheckRequested,
          ),
      ).toEqual([]);
      expect(plain.entries[0]?.secondJudging).toBeNull();
    });

    it('judges the runs of an ended replay that is no calibration twice when asked, and no run twice again (DOP-76)', () => {
      const plain = judgedRun(
        reserved(aReplay({ count: 1, candidate: live }), 1),
        0,
        checksOf('passed'),
        true,
      );

      plain.pullEvents();
      expect(plain.toRejudge).toBe(1);

      const asked = plain.rejudgingRequested();

      expect(asked.pullEvents()).toEqual([
        new ReplayRejudgingRequested(plain.id, plain.workspaceId, run(0)),
      ]);
      expect(asked.entries[0]?.secondJudging?.pending).toBe(true);
      expect(asked.entries[0]?.recheck).toBeNull();
      expect(asked.toRejudge).toBe(0);
      expect(asked.rejudgingRequested()).toBe(asked);
    });

    it('judges no run twice while the replay is in progress', () => {
      expect(() =>
        reserved(
          aReplay({ count: 1, candidate: live }),
          1,
        ).rejudgingRequested(),
      ).toThrow(InvalidReplayError);
    });
  });
});

describe('a calibration paused at its ceiling', () => {
  const calibrating = (ceiling: number) =>
    reserved(
      aReplay({
        id: 'replay_calibration',
        candidate: candidateOf('live'),
        calibration: true,
        count: 2,
        repeats: 2,
        ceiling,
      }),
      2,
    )
      .confirm(run(0), FINGERPRINT, NOW)
      .confirm(run(1), FINGERPRINT, NOW);

  // Its first run spends its ceiling while its second still runs.
  const pausedHalfway = () => {
    const paused = ranToEnd(calibrating(2), run(0), 'completed', 2.5);

    paused.pullEvents();

    return paused;
  };

  const resumedUnder = (replay: Replay, ceiling: number) =>
    replay.resumed({
      at: later(120_000),
      ceiling: Money.ceiling(ceiling, 'USD'),
      judgingPart: Money.none('USD'),
      by: BY,
    });

  it('pauses rather than ends, keeping its finished runs, cancelling only runs no runner took, and holding no runner', () => {
    const replay = ranToEnd(calibrating(2), run(0), 'completed', 2.5);

    expect(replay.current).toBe('paused');
    expect(replay.pausedAt).toEqual(later(61_000));
    expect(replay.endedAt).toBeNull();
    expect(replay.isDispatching).toBe(false);
    expect(replay.entries.map((each) => each.ending)).toEqual([
      'completed',
      null,
      null,
      null,
    ]);
    expect(replay.entries[0]?.verdict).not.toBeNull();
    expect(
      replay.pullEvents().filter((each) => each instanceof ReplayEnded),
    ).toEqual([]);
    expect(replay.reserving(slots(2), runIds(), NOW)).toBe(replay);
    // Its second run still occupies a runner, so it waits for it before it resumes.
    expect(replay.isResumable).toBe(false);
  });

  it('judges a run that ends while it is paused, and then resumes paying only for the runs left', () => {
    const paused = ranToEnd(pausedHalfway(), run(1), 'completed', 0.5);

    expect(paused.current).toBe('paused');
    expect(paused.entries[2]?.verdict).not.toBeNull();
    expect(paused.isResumable).toBe(true);
    expect(paused.runsLeft).toBe(2);
    expect(paused.judgedRuns).toBe(2);

    const resumed = resumedUnder(paused, 8);

    expect(resumed.current).toBe('queued');
    expect(resumed.ceiling).toEqual(Money.ceiling(8, 'USD'));
    expect(resumed.entries.map((each) => each.ending)).toEqual([
      'completed',
      null,
      'completed',
      null,
    ]);
    expect(resumed.spent).toEqual(paused.spent);

    const reserving = resumed.reserving(slots(2), runIds(), NOW);

    expect(reserving.runsInFlight).toHaveLength(2);
  });

  it('finishes with every run, those before the pause and after it, read together', () => {
    let replay = resumedUnder(
      ranToEnd(pausedHalfway(), run(1), 'completed', 0.5),
      8,
    );
    const next = runIds();

    // Two runs already ran, so the next two reserved are new.
    next();
    next();
    replay = replay.reserving(slots(2), next, NOW);

    for (const each of replay.runsInFlight) {
      replay = ranToEnd(replay, each, 'completed', 0.5);
    }

    expect(replay.current).toBe('finished');
    expect(replay.entries.every((each) => each.verdict !== null)).toBe(true);
    expect(replay.spent).toEqual(Money.of(4, 'USD'));
  });

  it('refuses to resume under a ceiling in another currency or one smaller than its judging part', () => {
    const paused = ranToEnd(pausedHalfway(), run(1), 'completed', 0.5);

    expect(() =>
      paused.resumed({
        at: NOW,
        ceiling: Money.ceiling(5, 'EUR'),
        judgingPart: Money.none('EUR'),
        by: BY,
      }),
    ).toThrow(InvalidReplayError);
    expect(() =>
      paused.resumed({
        at: NOW,
        ceiling: Money.ceiling(5, 'USD'),
        judgingPart: Money.of(6, 'USD'),
        by: BY,
      }),
    ).toThrow(InvalidReplayError);
  });

  it('ends for good when stopped while paused, as when its config or judge changed', () => {
    const paused = ranToEnd(pausedHalfway(), run(1), 'completed', 0.5);
    const stopped = paused.stop(NOW, BY, 'judge-changed');

    expect(stopped.current).toBe('stopped');
    expect(stopped.stoppedBecause).toBe('judge-changed');
    expect(stopped.isResumable).toBe(false);
    expect(
      stopped.pullEvents().some((each) => each instanceof ReplayEnded),
    ).toBe(true);
    expect(() => resumedUnder(stopped, 5)).toThrow(InvalidReplayError);
  });

  it('pauses only a station calibration outside a search: a check or a search replay still ends at its ceiling', () => {
    const check = ranToEnd(
      reserved(aReplay({ count: 4, ceiling: 2 }), 2).confirm(
        run(0),
        FINGERPRINT,
        NOW,
      ),
      run(0),
      'completed',
      2.5,
    );

    expect(check.current).toBe('ceiling-reached');
    expect(check.isResumable).toBe(false);
  });

  it('pauses when judging reaches its ceiling after every run ended, so the judging it holds is not left waiting for good', () => {
    const runs = [run(0), run(1), run(2), run(3)];
    let replay = reserved(
      aReplay({
        id: 'replay_calibration',
        candidate: candidateOf('live'),
        calibration: true,
        count: 2,
        repeats: 2,
        ceiling: 100,
      }),
      4,
    );

    for (const each of runs) {
      replay = replay
        .confirm(each, FINGERPRINT, NOW)
        .recordRunEnd(each, endOf('completed'))
        .recordReview(each, ChangeChecks.of([]), null, later(60_000))
        .measure(each, measuresOf(1), later(61_000));
    }

    expect(replay.current).toBe('running');
    expect(replay.entries.every((each) => each.hasEnded)).toBe(true);

    const paused = replay.spentSoFarAt(
      Money.of(100, 'USD'),
      Money.of(100, 'USD'),
      later(62_000),
    );

    expect(paused.current).toBe('paused');
    expect(paused.isResumable).toBe(true);
    expect(paused.runsLeft).toBe(0);

    let judged = resumedUnder(paused, 200);

    for (const each of runs) {
      judged = judged.recordVerdict(each, REFERENCE_MET, later(63_000));
    }

    expect(judged.current).toBe('finished');
  });

  it('is taken up as its resume says: resumed, ended once its config or judge changed, or left waiting', () => {
    const paused = ranToEnd(pausedHalfway(), run(1), 'completed', 0.5);

    expect(
      paused.takenUp(
        {
          kind: 'resumes',
          ceiling: Money.ceiling(8, 'USD'),
          judgingPart: Money.none('USD'),
          needed: Money.of(4, 'USD'),
        },
        NOW,
        BY,
      ).current,
    ).toBe('queued');
    expect(paused.takenUp({ kind: 'judge-changed' }, NOW, BY).current).toBe(
      'stopped',
    );
    expect(paused.takenUp({ kind: 'stale' }, NOW, BY).stoppedBecause).toBe(
      'stale',
    );
    expect(paused.takenUp({ kind: 'waits' }, NOW, BY)).toBe(paused);
    expect(
      paused.takenUp({ kind: 'paused', pause: { kind: 'unpriced' } }, NOW, BY),
    ).toBe(paused);
  });

  it('resumes a calibration that ended at its ceiling before pausing existed, judging the runs its ceiling left unjudged', () => {
    // Its second run ended unjudged.
    const paused = pausedHalfway()
      .recordRunEnd(run(1), endOf('completed'))
      .recordReview(run(1), ChangeChecks.of([]), null, later(60_000))
      .measure(run(1), measuresOf(0.5), later(61_000));
    const stored = stateOf(paused);
    const legacy = Replay.rehydrate({
      ...stored,
      stage: { kind: 'ceiling-reached', endedAt: NOW, stop: null },
      entries: paused.entries.map((each, place) =>
        place === 2
          ? each.judgingFailed('stopped-before-judging')
          : each.skipped(),
      ),
    });

    expect(legacy.current).toBe('ceiling-reached');
    expect(legacy.isResumable).toBe(true);

    const resumed = resumedUnder(legacy, 5);

    expect(resumed.current).toBe('queued');
    expect(resumed.entries[2]?.verdict).toBeNull();
    expect(
      resumed
        .pullEvents()
        .filter((each) => each instanceof ReplayJudgingRequested),
    ).toEqual([
      new ReplayJudgingRequested(
        resumed.id,
        resumed.workspaceId,
        resumed.candidateId,
        run(1),
        RunId.of('original_0'),
      ),
    ]);
  });
});
