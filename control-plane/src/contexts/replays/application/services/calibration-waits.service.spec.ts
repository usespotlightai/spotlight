import {
  A_JUDGE,
  judgesReading,
} from '@replays/application/ports/judges.fake-spec';
import type { JudgedRounds } from '@replays/application/ports/judging-waits.port';
import { CalibrationWaits } from '@replays/application/services/calibration-waits.service';
import { InMemoryChangeJudgings } from '@replays/application/services/judgings.fake-spec';
import { ChangeJudging } from '@replays/domain/aggregates/change-judging.aggregate';
import { OwnWorkJudgment } from '@replays/domain/aggregates/own-work-judgment.aggregate';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import {
  aReplay,
  candidateOf,
  CONCLUDING_CHECKS,
  endOf,
  JUDGE,
  measuresOf,
  NOW,
  runIds,
  slots,
  STATION,
} from '@replays/domain/replays.fake-spec';
import { AcceptedReference } from '@replays/domain/value-objects/accepted-reference.vo';
import type { StuckRun } from '@replays/domain/value-objects/calibration-wait';
import type { JudgeReading } from '@replays/domain/value-objects/team-judge.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { beforeEach, describe, expect, it } from 'vitest';

const JUDGED = RunId.of('replay_run_0');
const REPLAYING = RunId.of('replay_run_1');
const SENT_BACK = RunId.of('run_sent_back');
const ACCEPTED = RunId.of('run_accepted');

const STUCK: StuckRun = {
  itsTurn: false,
  reason: 'no-pool-matches',
  since: NOW,
  quiet: null,
  image: null,
  until: null,
  harness: null,
};

// Its first run waits for the judge, and its second still replays.
const calibrating = (): Replay =>
  aReplay({
    candidate: candidateOf('live'),
    repeats: 2,
    calibration: true,
    ceiling: 50,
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
    reference: AcceptedReference.of({ run: ACCEPTED, stacks: [] }),
    checks: null,
    at: NOW,
  });

const askOf = (runId: RunId) => ({
  runId,
  workspaceId: STATION.workspaceId,
  teamId: STATION.teamId,
  criteria: JUDGE,
  reference: ACCEPTED,
  referenceStacks: [],
  now: NOW,
});

const waitingForItsSession = (judging: ChangeJudging): ChangeJudging =>
  judging.leaseJob(NOW).waitJob(NOW);

describe('CalibrationWaits', () => {
  let judgings: InMemoryChangeJudgings;
  let asked: JudgedRounds[];
  let ownWork: readonly OwnWorkJudgment[];
  let replaying: readonly StuckRun[];

  const waitOf = (replay: Replay, reading?: JudgeReading) =>
    new CalibrationWaits(
      {
        waitsOf: async (runs) =>
          runs.some((each) => each.equals(REPLAYING)) ? replaying : [],
      },
      {
        of: async (rounds) => {
          asked.push(rounds);
          return [STUCK];
        },
      },
      judgesReading(reading && (() => reading)),
      judgings,
      { ofReplays: async () => ownWork },
      { now: () => NOW, sleep: async () => {} },
    ).of(replay);

  beforeEach(() => {
    judgings = new InMemoryChangeJudgings();
    asked = [];
    ownWork = [];
    replaying = [];
  });

  it('says why a replay run cannot start', async () => {
    replaying = [STUCK];

    expect(await waitOf(calibrating())).toEqual({ work: 'replay', run: STUCK });
    expect(asked).toEqual([]);
  });

  it('says why the team’s judge cannot start on the judgings it was asked for', async () => {
    const replay = calibrating();
    ownWork = [ownWorkOf(replay)];
    await judgings.add(
      waitingForItsSession(
        ChangeJudging.requested({ ...askOf(JUDGED), judgedBy: null }),
      ),
    );
    await judgings.add(
      waitingForItsSession(
        ChangeJudging.ownWork({ ...askOf(SENT_BACK), judgedBy: 'judge_1' }),
      ),
    );

    expect(await waitOf(replay)).toEqual({ work: 'judging', run: STUCK });
    expect(asked).toHaveLength(1);
    expect(asked[0]?.judge).toBe(A_JUDGE);
    expect(
      asked[0]?.rounds.map((each) => [
        each.runId.value,
        each.judging,
        each.attempt,
      ]),
    ).toEqual([
      [JUDGED.value, 1, 1],
      [SENT_BACK.value, 7, 1],
    ]);
  });

  it('leaves out a judging that is not the calibration’s, such as a judge proposal’s on the same run', async () => {
    await judgings.add(
      waitingForItsSession(
        ChangeJudging.proposalMarking({
          ...askOf(JUDGED),
          claims: ['It retries.'],
          judgedBy: 'judge_1',
        }),
      ),
    );

    expect(await waitOf(calibrating())).toBeNull();
    expect(asked).toEqual([]);
  });

  it('says nothing of a judging that asked for no session yet', async () => {
    await judgings.add(
      ChangeJudging.requested({ ...askOf(JUDGED), judgedBy: null }),
    );

    expect(await waitOf(calibrating())).toBeNull();
    expect(asked).toEqual([]);
  });

  it('looks for no session while the team has no judge that can judge', async () => {
    await judgings.add(
      waitingForItsSession(
        ChangeJudging.requested({ ...askOf(JUDGED), judgedBy: null }),
      ),
    );

    expect(await waitOf(calibrating(), { status: 'unset' })).toBeNull();
    expect(asked).toEqual([]);
  });
});
