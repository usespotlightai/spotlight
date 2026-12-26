import { Candidate } from '@replays/domain/aggregates/candidate.aggregate';
import { Replay } from '@replays/domain/aggregates/replay.aggregate';
import {
  aSet,
  BY,
  candidateOf,
  endOf,
  FINGERPRINT,
  JUDGE,
  later,
  LIVE_FINGERPRINT,
  measuresOf,
  NOW,
  replayedAs,
  runIds,
  slots,
} from '@replays/domain/replays.fake-spec';
import {
  HEALTH_SAMPLES_PER_GROUP,
  healthSamplesOf,
  measuredUnderway,
  setHealthOf,
  wantsCalibration,
} from '@replays/domain/services/set-health';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { ChangeChecks } from '@replays/domain/value-objects/change-checks.vo';
import { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { A_TEAM_JUDGE } from '@replays/domain/value-objects/team-judge.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';

const MIN_GAIN = 0.05;

const SET = aSet(6);

const SCORED = candidateOf('live', 'candidate_scored', JUDGE, 'npm test');

const PLAIN = candidateOf('live', 'candidate_plain');

const checksOf = (state: 'passed' | 'failed') =>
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
    claims: ['It drains the queue.'],
    passThreshold: 1,
    model: 'judge/model',
    reference: true,
    reasons: [],
    guidance: null,
  });

const started = (
  id: string,
  candidate: Candidate,
  repeats: number,
  calibration = false,
  runSubset: readonly RunId[] | null = null,
  against: Replay | null = null,
) => {
  const replay = Replay.start({
    judge: A_TEAM_JUDGE,
    id: ReplayId.of(id),
    set: SET.snapshot,
    candidate: candidate.asReplayed,
    baseline: false,
    ceiling: Money.ceiling(100, 'USD'),
    at: NOW,
    by: BY,
    repeats,
    calibration,
    ...(against
      ? {
          oracle: {
            answers: (runSubset ?? SET.runs).map((run) => ({
              run,
              answer: 'accepted' as const,
            })),
            against: against.asOracleReference,
            live: PLAIN.asReplayed,
          },
        }
      : runSubset
        ? { runSubset }
        : {}),
  });

  replay.pullEvents();

  return replay.reserving(slots(replay.entries.length), runIds(), new Date());
};

const calibrated = (
  passing: (place: number) => boolean,
  checked: (place: number) => 'passed' | 'failed' = () => 'passed',
) =>
  started('replay_calibration', SCORED, 2, true).entries.reduce(
    (built, entry, place) => {
      const run = present(entry.run);

      return built
        .confirm(run, FINGERPRINT, NOW)
        .recordRunEnd(run, endOf('completed'))
        .measure(run, measuresOf(1), later(61_000))
        .recordReview(run, checksOf(checked(place)), null, later(62_000))
        .recordVerdict(run, verdictOf(passing(place)), later(63_000));
    },
    started('replay_calibration', SCORED, 2, true),
  );

const plainly = (
  id: string,
  candidate: Candidate,
  failing: readonly string[],
  runSubset: readonly RunId[] | null = null,
) =>
  replayedAs(
    started(
      id,
      candidate,
      1,
      false,
      runSubset,
      candidate.isOracle ? finishedLive() : null,
    ),
    (original) => (failing.includes(original) ? 'failed' : 'completed'),
  );

const finishedLive = (): Replay => plainly('replay_live', PLAIN, []);

const ORACLE = Candidate.oracleOf(PLAIN, {
  id: CandidateId.of('candidate_oracle'),
  at: NOW,
});

describe('setHealthOf', () => {
  it('reads a set as saturated when its newest finished live replay passes more than 95% of it', () => {
    const health = setHealthOf(
      [plainly('replay_live', PLAIN, []).outcome()],
      [PLAIN],
      FINGERPRINT,
      MIN_GAIN,
    );

    expect(health.saturation).toMatchObject({ rate: 1, saturated: true });
    expect(health.saturation?.replayId.value).toBe('replay_live');
    expect(
      setHealthOf(
        [plainly('replay_live', PLAIN, ['original_0']).outcome()],
        [PLAIN],
        FINGERPRINT,
        MIN_GAIN,
      ).saturation?.saturated,
    ).toBe(false);
  });

  it('reads saturation only off a whole-set live replay of the live config as it is now', () => {
    const partial = replayedAs(
      started('replay_part', PLAIN, 1, false, [SET.runs[0]]),
      () => 'completed',
    );

    expect(
      setHealthOf([partial.outcome()], [PLAIN], FINGERPRINT, MIN_GAIN)
        .saturation,
    ).toBeNull();
    expect(
      setHealthOf(
        [plainly('replay_live', PLAIN, []).outcome()],
        [PLAIN],
        LIVE_FINGERPRINT,
        MIN_GAIN,
      ).saturation,
    ).toBeNull();
    expect(setHealthOf([], [], FINGERPRINT, MIN_GAIN)).toEqual({
      noise: null,
      saturation: null,
      judge: null,
      checks: null,
      oracle: null,
    });
  });

  it('reads how often the judge agreed with itself on the newest calibration, and marks it unstable below 80%', () => {
    const calibration = calibrated(() => true);
    const answered = calibration.entries.reduce(
      (built, entry, place) =>
        built.recordRejudgment(present(entry.run), verdictOf(place >= 3)),
      calibration,
    );
    const health = setHealthOf(
      [answered.outcome()],
      [SCORED],
      FINGERPRINT,
      MIN_GAIN,
    );

    expect(health.judge).toMatchObject({
      compared: 12,
      agreed: 9,
      pending: 0,
      agreement: 0.75,
      unstable: true,
      unread: false,
    });
    expect(
      setHealthOf([calibration.outcome()], [SCORED], FINGERPRINT, MIN_GAIN)
        .judge,
    ).toMatchObject({
      compared: 0,
      pending: 12,
      agreement: null,
      unstable: false,
      unread: false,
    });
  });

  it('says the judge could not be read once every second judging is back without a verdict, as when the team’s judge changed', () => {
    const calibration = calibrated(() => true);
    const healthWhen = (failed: number) =>
      setHealthOf(
        [
          calibration.entries
            .slice(0, failed)
            .reduce(
              (built, { run }) =>
                built.recordRejudgingFailure(present(run), 'judge-changed'),
              calibration,
            )
            .outcome(),
        ],
        [SCORED],
        FINGERPRINT,
        MIN_GAIN,
      ).judge;

    expect(healthWhen(11)).toMatchObject({ pending: 1, unread: false });
    expect(healthWhen(12)).toMatchObject({
      compared: 0,
      pending: 0,
      agreement: null,
      unstable: false,
      unread: true,
    });
  });

  describe('on a newer reading of the live config judged once (DOP-76)', () => {
    const unstable = () => {
      const calibration = calibrated(() => true);

      return calibration.entries.reduce(
        (built, entry, place) =>
          built.recordRejudgment(present(entry.run), verdictOf(place >= 3)),
        calibration,
      );
    };
    const newer = () => {
      const plain = started('replay_newer', SCORED, 2);

      return plain.entries.reduce((built, entry) => {
        const run = present(entry.run);

        return built
          .confirm(run, FINGERPRINT, NOW)
          .recordRunEnd(run, endOf('completed'))
          .measure(run, measuresOf(1), later(120_000))
          .recordReview(run, checksOf('passed'), null, later(121_000))
          .recordVerdict(run, verdictOf(true), later(122_000));
      }, plain);
    };
    const rejudged = (replay: Replay, agreeing: (place: number) => boolean) =>
      replay.entries.reduce(
        (built, entry, place) =>
          built.recordRejudgment(
            present(entry.run),
            verdictOf(agreeing(place)),
          ),
        replay.rejudgingRequested(),
      );

    it('reads the judge on the older calibration and says a newer reading is not judged twice', () => {
      const judge = setHealthOf(
        [unstable().outcome(), newer().outcome()],
        [SCORED],
        FINGERPRINT,
        MIN_GAIN,
      ).judge;

      expect(judge).toMatchObject({ agreement: 0.75, unstable: true });
      expect(judge?.replayId.value).toBe('replay_calibration');
      expect(judge?.newer?.replayId.value).toBe('replay_newer');
      expect(judge?.newer?.at).toEqual(later(122_000));
    });

    it('says nothing of a newer reading that has no run left to judge twice', () => {
      const failed = newer()
        .rejudgingRequested()
        .entries.reduce(
          (built, entry) =>
            built.recordRejudgingFailure(present(entry.run), 'errored'),
          newer().rejudgingRequested(),
        );
      const judge = setHealthOf(
        [unstable().outcome(), failed.outcome()],
        [SCORED],
        FINGERPRINT,
        MIN_GAIN,
      ).judge;

      expect(judge?.replayId.value).toBe('replay_calibration');
      expect(judge?.newer).toBeNull();
    });

    it('keeps the older reading while the newer one is judged twice, then reads the newer one', () => {
      const asked = newer().rejudgingRequested();
      const waiting = setHealthOf(
        [unstable().outcome(), asked.outcome()],
        [SCORED],
        FINGERPRINT,
        MIN_GAIN,
      ).judge;

      expect(waiting?.replayId.value).toBe('replay_calibration');
      expect(waiting?.newer?.replayId.value).toBe('replay_newer');

      const read = setHealthOf(
        [unstable().outcome(), rejudged(newer(), () => true).outcome()],
        [SCORED],
        FINGERPRINT,
        MIN_GAIN,
      ).judge;

      expect(read).toMatchObject({
        compared: 12,
        agreed: 12,
        unstable: false,
        newer: null,
      });
      expect(read?.replayId.value).toBe('replay_newer');
    });
  });

  describe('once the live config changed after an unstable reading (DOP-77)', () => {
    const NEW = candidateOf(
      'live',
      'candidate_new',
      JUDGE,
      'npm test',
      LIVE_FINGERPRINT,
    );
    const judgedOnce = (id: string, calibration: boolean) => {
      const plain = started(id, NEW, 2, calibration);

      return plain.entries.reduce((built, entry) => {
        const run = present(entry.run);

        return built
          .confirm(run, LIVE_FINGERPRINT, NOW)
          .recordRunEnd(run, endOf('completed'))
          .measure(run, measuresOf(1), later(120_000))
          .recordReview(run, checksOf('passed'), null, later(121_000))
          .recordVerdict(run, verdictOf(true), later(122_000));
      }, plain);
    };
    const earlierWith = (agreeing: (place: number) => boolean) => {
      const calibration = calibrated(() => true);

      return calibration.entries.reduce(
        (built, entry, place) =>
          built.recordRejudgment(
            present(entry.run),
            verdictOf(agreeing(place)),
          ),
        calibration,
      );
    };
    const judgeOf = (replays: readonly Replay[]) =>
      setHealthOf(
        replays.map((each) => each.outcome()),
        [SCORED, NEW],
        LIVE_FINGERPRINT,
        MIN_GAIN,
      ).judge;

    it('holds the unstable reading of the config before until the live one is read', () => {
      const judge = judgeOf([earlierWith((place) => place >= 3)]);

      expect(judge).toMatchObject({
        agreement: 0.75,
        unstable: true,
        earlierConfig: true,
        measuring: false,
        newer: null,
      });
      expect(judge?.replayId.value).toBe('replay_calibration');
    });

    it('holds nothing when the reading before was stable', () => {
      expect(judgeOf([earlierWith(() => true)])).toBeNull();
    });

    it('names a later reading of the live config judged once, and says one is being judged twice', () => {
      const unstable = earlierWith((place) => place >= 3);
      const once = judgedOnce('replay_once', false);

      expect(judgeOf([unstable, once])?.newer?.replayId.value).toBe(
        'replay_once',
      );
      expect(judgeOf([unstable, once.rejudgingRequested()])).toMatchObject({
        earlierConfig: true,
        measuring: true,
        newer: null,
      });

      const asked = once.rejudgingRequested();
      const partly = asked.recordRejudgment(
        present(asked.entries[0]?.run),
        verdictOf(true),
      );

      expect(judgeOf([unstable, partly])).toMatchObject({
        agreement: 0.75,
        earlierConfig: true,
        measuring: true,
      });
    });

    it('asks for a calibration again when a replay of the live config compared no second verdict', () => {
      const asked = judgedOnce('replay_once', false).rejudgingRequested();
      const failed = asked.entries.reduce(
        (built, entry) =>
          built.recordRejudgingFailure(present(entry.run), 'errored'),
        asked,
      );

      expect(
        judgeOf([earlierWith((place) => place >= 3), failed]),
      ).toMatchObject({
        earlierConfig: true,
        measuring: false,
        newer: null,
      });
    });

    it('reads the live config once a replay of it judged its runs twice', () => {
      const asked = judgedOnce('replay_once', false).rejudgingRequested();
      const read = asked.entries.reduce(
        (built, entry) =>
          built.recordRejudgment(present(entry.run), verdictOf(true)),
        asked,
      );
      const judge = judgeOf([earlierWith((place) => place >= 3), read]);

      expect(judge).toMatchObject({
        agreement: 1,
        unstable: false,
        earlierConfig: false,
      });
      expect(judge?.replayId.value).toBe('replay_once');
    });

    it('says a calibration of the live config under way is reading it', () => {
      const health = setHealthOf(
        [earlierWith((place) => place >= 3).outcome()],
        [SCORED, NEW],
        LIVE_FINGERPRINT,
        MIN_GAIN,
      );
      const running = started('replay_running', NEW, 2, true);

      expect(
        measuredUnderway(
          health,
          [running.outcome()],
          [SCORED, NEW],
          LIVE_FINGERPRINT,
        ).judge,
      ).toMatchObject({ earlierConfig: true, measuring: true });
      expect(
        measuredUnderway(
          health,
          [started('replay_plain', NEW, 2).outcome()],
          [SCORED, NEW],
          LIVE_FINGERPRINT,
        ).judge?.measuring,
      ).toBe(false);
    });
  });

  it('lists the runs whose check came out differently the second time', () => {
    const calibration = calibrated(() => true);
    const rechecked = calibration.entries.reduce(
      (built, entry, place) =>
        built.recheck(
          present(entry.run),
          checksOf(place === 1 ? 'failed' : 'passed'),
        ),
      calibration,
    );
    const checks = setHealthOf(
      [rechecked.outcome()],
      [SCORED],
      FINGERPRINT,
      MIN_GAIN,
    ).checks;

    expect(checks).toMatchObject({ rechecked: 12, pending: 0 });
    expect(
      checks?.flaky.map((each) => [
        each.taskId.value,
        each.original.value,
        each.first,
        each.recheck,
      ]),
    ).toEqual([['task_1', 'original_1', 'passed', 'failed']]);
  });

  it('has no judge or check consistency without a finished calibration', () => {
    const health = setHealthOf(
      [plainly('replay_live', PLAIN, []).outcome()],
      [PLAIN],
      FINGERPRINT,
      MIN_GAIN,
    );

    expect(health.judge).toBeNull();
    expect(health.checks).toBeNull();
  });

  it('says a set has room to improve when the answer does clearly better than the live config', () => {
    const health = setHealthOf(
      [
        plainly('replay_live', PLAIN, [
          'original_0',
          'original_1',
          'original_2',
        ]).outcome(),
        plainly('replay_oracle', ORACLE, []).outcome(),
      ],
      [PLAIN, ORACLE],
      FINGERPRINT,
      MIN_GAIN,
    );

    expect(health.oracle).toMatchObject({
      repeats: 1,
      state: 'finished',
      answered: 6,
      live: 0.5,
      withAnswer: 1,
      roomToImprove: true,
    });
    expect(health.oracle?.referenceReplayId?.value).toBe('replay_live');
    expect(health.oracle?.gain?.significance).toBe('better');
  });

  it('compares only the runs handed an answer, and says when the answer leaves no room', () => {
    const answered = SET.entries.slice(0, 5).map((each) => each.runId);
    const oracle = setHealthOf(
      [
        plainly('replay_live', PLAIN, ['original_5']).outcome(),
        plainly('replay_oracle', ORACLE, [], answered).outcome(),
      ],
      [PLAIN, ORACLE],
      FINGERPRINT,
      MIN_GAIN,
    ).oracle;

    expect(oracle).toMatchObject({
      answered: 5,
      live: 1,
      withAnswer: 1,
      roomToImprove: false,
    });
    expect(oracle?.gain?.tasks).toBe(5);
  });

  it('cannot tell the room from fewer than five runs handed an answer', () => {
    const answered = SET.entries.slice(0, 3).map((each) => each.runId);
    const oracle = setHealthOf(
      [
        plainly('replay_live', PLAIN, ['original_0', 'original_1']).outcome(),
        plainly('replay_oracle', ORACLE, [], answered).outcome(),
      ],
      [PLAIN, ORACLE],
      FINGERPRINT,
      MIN_GAIN,
    ).oracle;

    expect(oracle?.answered).toBe(3);
    expect(oracle?.gain?.tasks).toBe(3);
    expect(oracle?.roomToImprove).toBeNull();
  });

  it('shows no reading until its replay finishes, and reads only one of the live config as it is now', () => {
    const inProgress = started(
      'replay_oracle',
      ORACLE,
      1,
      false,
      null,
      finishedLive(),
    );

    expect(
      setHealthOf(
        [plainly('replay_live', PLAIN, []).outcome(), inProgress.outcome()],
        [PLAIN, ORACLE],
        FINGERPRINT,
        MIN_GAIN,
      ).oracle,
    ).toMatchObject({
      state: 'running',
      live: null,
      withAnswer: null,
      gain: null,
      roomToImprove: null,
    });
    expect(
      setHealthOf(
        [plainly('replay_oracle', ORACLE, []).outcome()],
        [ORACLE],
        LIVE_FINGERPRINT,
        MIN_GAIN,
      ).oracle,
    ).toBeNull();
  });

  it('says the replay it was compared with stopped, rather than waiting on it for ever', () => {
    const stoppedLive = started('replay_live', PLAIN, 1).stop(
      later(1),
      BY,
      'search-ended',
    );
    const oracle = setHealthOf(
      [stoppedLive.outcome(), plainly('replay_oracle', ORACLE, []).outcome()],
      [PLAIN, ORACLE],
      FINGERPRINT,
      MIN_GAIN,
    ).oracle;

    expect(oracle).toMatchObject({
      referenceState: 'stopped',
      gain: null,
      roomToImprove: null,
    });
    expect(
      setHealthOf(
        [plainly('replay_oracle', ORACLE, []).outcome()],
        [ORACLE],
        FINGERPRINT,
        MIN_GAIN,
      ).oracle?.referenceState,
    ).toBe('gone');
  });
});

describe('wantsCalibration', () => {
  const FINGER = SCORED.fingerprint;

  it('wants one for a set of at least five runs with no calibration of the live config', () => {
    expect(wantsCalibration(SET, [], [SCORED], FINGER)).toBe(true);
    expect(wantsCalibration(aSet(4), [], [SCORED], FINGER)).toBe(false);
  });

  it('wants none while a calibration of these runs and this live config runs or finished', () => {
    expect(
      wantsCalibration(
        SET,
        [calibrated(() => true).outcome()],
        [SCORED],
        FINGER,
      ),
    ).toBe(false);
  });

  it('wants none after a calibration started by hand of these runs, but one after a replay that judges each run once (DOP-77)', () => {
    expect(
      wantsCalibration(
        SET,
        [started('replay_hand', SCORED, 2, true).outcome()],
        [SCORED],
        FINGER,
      ),
    ).toBe(false);
    expect(
      wantsCalibration(
        SET,
        [started('replay_plain', SCORED, 2).outcome()],
        [SCORED],
        FINGER,
      ),
    ).toBe(true);
  });

  it('wants one again once the live config or the runs of the set changed', () => {
    const calibration = calibrated(() => true);

    expect(
      wantsCalibration(
        SET,
        [calibration.outcome()],
        [SCORED],
        LIVE_FINGERPRINT,
      ),
    ).toBe(true);
    expect(
      wantsCalibration(aSet(7), [calibration.outcome()], [SCORED], FINGER),
    ).toBe(true);
  });
});

describe('healthSamplesOf', () => {
  const sample = (
    id: string,
    group: string | null,
    sampledAt: number,
    setId = 'set_1',
  ) => ({
    id: { value: id },
    setId: { value: setId },
    healthSampleGroup: group === null ? null : { value: group },
    sampledAt: later(sampledAt),
    startedAt: later(sampledAt - 1),
  });

  it('keeps the newest samples of each set and group, oldest first, and no replay outside a group', () => {
    const picked = healthSamplesOf([
      sample('a', 'live:plain:1', 1),
      sample('b', 'live:plain:1', 2),
      sample('c', 'live:plain:1', 3),
      sample('d', 'live:plain:1', 4),
      sample('e', 'other:plain:1', 1),
      sample('f', 'live:plain:1', 5, 'set_2'),
      sample('g', null, 9),
    ]);

    expect(picked.map((each) => each.id.value)).toEqual([
      'e',
      'b',
      'c',
      'd',
      'f',
    ]);
    expect(HEALTH_SAMPLES_PER_GROUP).toBe(3);
  });
});
