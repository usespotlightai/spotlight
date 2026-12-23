import { CalibrationWaits } from '@replays/application/services/calibration-waits.service';
import { OwnWorkJudgment } from '@replays/domain/aggregates/own-work-judgment.aggregate';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import {
  aReplay,
  candidateOf,
  CONCLUDING_CHECKS,
  endOf,
  measuresOf,
  NOW,
  runIds,
  slots,
  STATION,
} from '@replays/domain/replays.fake-spec';
import { AcceptedReference } from '@replays/domain/value-objects/accepted-reference.vo';
import type { RunWaitFact } from '@runs/application/ports/run-facts.port';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

const JUDGED = RunId.of('replay_run_0');
const REPLAYING = RunId.of('replay_run_1');
const SENT_BACK = RunId.of('run_sent_back');

const waitFor = (reason: RunWaitFact['reason'], since = NOW): RunWaitFact => ({
  reason,
  since,
  quiet: null,
  image: null,
  until: null,
  harness: null,
});

// Its first run waits for the judge, and its second still replays.
const calibrating = (ceiling = 50): Replay =>
  aReplay({
    candidate: candidateOf('live'),
    repeats: 2,
    calibration: true,
    ceiling,
  })
    .reserving(slots(2), runIds(), NOW)
    .confirm(JUDGED, null, NOW)
    .confirm(REPLAYING, null, NOW)
    .recordRunEnd(JUDGED, endOf('completed'))
    .recordReview(JUDGED, CONCLUDING_CHECKS, null, NOW)
    .measure(JUDGED, measuresOf(0.4), NOW);

const ownWorkOf = (replay: Replay): OwnWorkJudgment =>
  OwnWorkJudgment.requested({
    replayId: replay.id,
    workspaceId: STATION.workspaceId,
    original: SENT_BACK,
    taskId: TaskId.of('task_1'),
    reference: AcceptedReference.of({
      run: RunId.of('run_accepted'),
      stacks: [],
    }),
    checks: null,
    at: NOW,
  });

const waiting = (
  waits: Readonly<Partial<Record<string, RunWaitFact>>>,
  ownWork: readonly OwnWorkJudgment[] = [],
) => {
  const of = async (runs: readonly RunId[]) =>
    runs.flatMap((each) => {
      const wait = waits[each.value];

      return wait ? [wait] : [];
    });

  return new CalibrationWaits(
    { waitsOf: of },
    { of: (_workspace, judged) => of(judged) },
    { ofReplays: async () => ownWork },
  );
};

describe('CalibrationWaits', () => {
  it('says why the judging of a replayed run cannot start, while another run still replays', async () => {
    const wait = waitFor('no-pool-matches');

    expect(await waiting({ [JUDGED.value]: wait }).of(calibrating())).toEqual({
      work: 'judging',
      wait,
    });
  });

  it('says why a replay run cannot start', async () => {
    const wait = waitFor('hosts-offline');

    expect(
      await waiting({ [REPLAYING.value]: wait }).of(calibrating()),
    ).toEqual({ work: 'replay', wait });
  });

  it('says why the judging of work people sent back cannot start', async () => {
    const wait = waitFor('usage-limit');
    const replay = calibrating();

    expect(
      await waiting({ [SENT_BACK.value]: wait }, [ownWorkOf(replay)]).of(
        replay,
      ),
    ).toEqual({ work: 'judging', wait });
  });

  it.each(['hosts-pull', 'no-pool-has-room'] as const)(
    'says nothing of a run that only waits its turn: %s',
    async (reason) => {
      const wait = waitFor(reason);

      expect(
        await waiting({
          [JUDGED.value]: wait,
          [REPLAYING.value]: wait,
        }).of(calibrating()),
      ).toBeNull();
    },
  );

  it('says nothing while no run waits', async () => {
    expect(await waiting({}).of(calibrating())).toBeNull();
  });

  it('names the oldest wait, past a run that waits its turn', async () => {
    const before = (minutes: number) =>
      new Date(NOW.getTime() - minutes * 60_000);
    const replay = calibrating();
    const oldest = waitFor('no-pool-matches', before(10));

    expect(
      await waiting(
        {
          [JUDGED.value]: waitFor('hosts-pull', before(60)),
          [REPLAYING.value]: waitFor('hosts-offline', before(5)),
          [SENT_BACK.value]: oldest,
        },
        [ownWorkOf(replay)],
      ).of(replay),
    ).toEqual({ work: 'judging', wait: oldest });
  });

  it('says nothing of a calibration paused at its ceiling, which waits for its budget', async () => {
    const paused = calibrating(0.3);

    expect(paused.isPaused).toBe(true);
    expect(
      await waiting({ [JUDGED.value]: waitFor('no-pool-matches') }).of(paused),
    ).toBeNull();
  });
});
