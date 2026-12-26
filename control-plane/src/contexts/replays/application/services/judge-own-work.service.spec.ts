import { JudgeOwnWork } from '@replays/application/services/judge-own-work.service';
import { InMemoryChangeJudgings } from '@replays/application/services/judgings.fake-spec';
import {
  CLOCK,
  FakeChangeReview,
  InMemoryReplays,
  QUIET,
  TRANSACTION,
} from '@replays/application/services/replays.fake-spec';
import { owesOwnWork } from '@replays/domain/aggregates/own-work-judgment.aggregate';
import { ReplaySet } from '@replays/domain/aggregates/replay-set.aggregate';
import {
  aSet,
  candidateOf,
  NOW,
  replayFor,
  STATION,
} from '@replays/domain/replays.fake-spec';
import { acceptedOf } from '@replays/domain/value-objects/accepted-reference.fake-spec';
import { AcceptedReference } from '@replays/domain/value-objects/accepted-reference.vo';
import { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import { OWN_WORK_ATTEMPT } from '@replays/domain/value-objects/judging-attempt';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { SetUsers } from '@replays/domain/value-objects/set-users.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { beforeEach, describe, expect, it } from 'vitest';

const SET = aSet(4);
const LIVE = candidateOf('live');
const SEARCHED = candidateOf('searched', 'searched_1');
const SENT_BACK = new Set(['original_1', 'original_2']);

const VERDICT = JudgeVerdict.of({
  reference: false,
  claimResults: [],
  claims: [],
  passThreshold: 1,
  model: 'judge/model',
  reasons: [],
  guidance: null,
});

let memory: InMemoryReplays;
let judgings: InMemoryChangeJudgings;
let changes: FakeChangeReview;
let judging: JudgeOwnWork;

beforeEach(async () => {
  memory = new InMemoryReplays();
  judgings = new InMemoryChangeJudgings();
  changes = new FakeChangeReview();
  await memory.setRepository.add(SET);
  await memory.candidateRepository.add(LIVE);
  await memory.candidateRepository.add(SEARCHED);
  judging = new JudgeOwnWork(
    memory.replayRepository,
    memory.candidateRepository,
    memory.setRepository,
    {
      among: async (runs) => ({
        firstRuns: new Set(runs.map((each) => each.value)),
        uncorrected: new Set(
          runs.map((each) => each.value).filter((each) => !SENT_BACK.has(each)),
        ),
        sentBack: SENT_BACK,
      }),
    },
    memory.ownWorkRepository,
    judgings,
    changes,
    TRANSACTION,
    CLOCK,
    QUIET,
  );
});

const started = async (id: string, candidate = LIVE.id.value, repeats = 2) => {
  await memory.replayRepository.add(
    replayFor(SET, id, candidate, null, true, repeats, null),
  );
  await judging.replayStarted(ReplayId.of(id));
};

describe('JudgeOwnWork (R11-P3-18)', () => {
  it('asks the live config’s judge about the work each first run people sent back handed over, against the change they accepted, once', async () => {
    await started('replay_live');
    await judging.replayStarted(ReplayId.of('replay_live'));

    expect(
      [...memory.ownWork.values()].map((each) => [
        each.original.value,
        each.reference?.run.value,
        each.isPending,
      ]),
    ).toEqual([
      ['original_1', 'accepted_original_1', true],
      ['original_2', 'accepted_original_2', true],
    ]);
    // Their held stacks are drafted, so the station's check on the work runs (R11-P1-88).
    expect(changes.wanted).toEqual(['original_1', 'original_2']);
  });

  it('asks only the judge the calibration was started under', async () => {
    await started('replay_live');

    const asked = await judgings.of(RunId.of('original_1'), OWN_WORK_ATTEMPT);

    expect(asked?.judgedBy).toBe(memory.replays.get('replay_live')?.judgedBy);
    expect(asked?.judgedOn('another judge', NOW).failure?.code).toBe(
      'judge-changed',
    );
  });

  it('drafts no stack of work pinned to its own run, which the judge cannot score (R11-P1-88)', async () => {
    const own = ReplaySet.create({
      id: ReplaySetId.of('set_own'),
      station: STATION,
      at: NOW,
    }).refresh(
      {
        add: ['original_1', 'original_2'].map((each, at) => ({
          runId: RunId.of(each),
          taskId: TaskId.of(`task_${at}`),
          stationId: STATION.stationId,
          unreplayableReason: null,
          reason: null,
          endedAt: NOW,
        })),
        remove: [],
        references: new Map([
          [
            'original_1',
            AcceptedReference.of({
              run: RunId.of('original_1'),
              stacks: ['cs_own'],
            }),
          ],
          ['original_2', acceptedOf(RunId.of('original_2'))],
        ]),
      },
      NOW,
      SetUsers.none(),
    );
    await memory.setRepository.add(own);
    await memory.replayRepository.add(
      replayFor(own, 'replay_own', LIVE.id.value, null, true, 2, null),
    );

    await judging.replayStarted(ReplayId.of('replay_own'));

    expect(changes.wanted).toEqual(['original_2']);
  });

  it('judges the work still when a held stack of it could not be drafted (R11-P1-88)', async () => {
    changes.wantStacksOf = async () => {
      throw new Error('drafting failed');
    };

    await started('replay_live');

    expect(
      [...memory.ownWork.values()].map((each) => each.original.value),
    ).toEqual(['original_1', 'original_2']);
    const asked = await judgings.of(RunId.of('original_1'), OWN_WORK_ATTEMPT);
    expect(asked?.reference.value).toBe('accepted_original_1');
    expect(asked?.criteria).toEqual(LIVE.judge);
    expect(
      owesOwnWork(
        await memory.ownWorkRepository.ofReplays([ReplayId.of('replay_live')]),
      ),
    ).toBe(true);
  });

  it('keeps the station check on each work with its judgment, so a failed check fails the work whatever the judge says (R11-P3-50)', async () => {
    changes.stacks.set('original_1', [
      {
        repository: 'repo',
        state: 'failed',
        skip: null,
        failedAt: ['the whole change'],
        spent: ModelSpent.none(),
      },
    ]);
    changes.stacks.set('original_2', [
      {
        repository: 'repo',
        state: 'not-generated',
        skip: null,
        failedAt: [],
        spent: ModelSpent.none(),
      },
    ]);
    await started('replay_live');

    const passing = JudgeVerdict.of({
      reference: true,
      claimResults: [],
      claims: [],
      passThreshold: 1,
      model: 'judge/model',
      reasons: [],
      guidance: null,
    });
    await judging.judged(RunId.of('original_1'), passing);
    await judging.judged(RunId.of('original_2'), passing);

    const [failed, unchecked] = [...memory.ownWork.values()];
    expect(failed.checks?.state).toBe('failed');
    expect(failed.scoredAt(0)).toMatchObject({
      concluded: true,
      succeeded: false,
    });
    expect(unchecked.checks?.why).toBe('not-generated');
    expect(unchecked.scoredAt(1)).toMatchObject({
      concluded: true,
      succeeded: null,
    });
  });

  it('reads the station check again when the verdict comes back, so one still running when the judge was asked counts once it failed (R11-P3-50)', async () => {
    changes.stacks.set('original_1', [
      {
        repository: 'repo',
        state: 'checking',
        skip: null,
        failedAt: [],
        spent: ModelSpent.none(),
      },
    ]);
    await started('replay_live');
    changes.stacks.set('original_1', [
      {
        repository: 'repo',
        state: 'failed',
        skip: null,
        failedAt: ['the whole change'],
        spent: ModelSpent.none(),
      },
    ]);

    await judging.judged(
      RunId.of('original_1'),
      JudgeVerdict.of({
        reference: true,
        claimResults: [],
        claims: [],
        passThreshold: 1,
        model: 'judge/model',
        reasons: [],
        guidance: null,
      }),
    );

    const [judged] = [...memory.ownWork.values()];
    expect(judged.checks?.state).toBe('failed');
    expect(judged.scoredAt(0).succeeded).toBe(false);
  });

  it('reads the station check again when it ends after the verdict came back, so the work is scored on it (R11-P3-50)', async () => {
    changes.stacks.set('original_1', [
      {
        repository: 'repo',
        state: 'checking',
        skip: null,
        failedAt: [],
        spent: ModelSpent.none(),
      },
    ]);
    await started('replay_live');
    await judging.judged(
      RunId.of('original_1'),
      JudgeVerdict.of({
        reference: true,
        claimResults: [],
        claims: [],
        passThreshold: 1,
        model: 'judge/model',
        reasons: [],
        guidance: null,
      }),
    );
    const [waiting] = [...memory.ownWork.values()];
    expect(waiting.scoredAt(0).concluded).toBe(false);

    changes.stacks.set('original_1', [
      {
        repository: 'repo',
        state: 'failed',
        skip: null,
        failedAt: ['the whole change'],
        spent: ModelSpent.none(),
      },
    ]);
    await judging.changeReviewed('original_1');
    await judging.changeReviewed('elsewhere');

    const [rechecked] = [...memory.ownWork.values()];
    expect(rechecked.scoredAt(0)).toMatchObject({
      concluded: true,
      succeeded: false,
    });
    expect(memory.ownWorkEvents.map((each) => each.kind)).toContain(
      'own-work.rechecked',
    );
  });

  it('asks nothing of a replay that reads no calibration', async () => {
    await started('replay_once', LIVE.id.value, 1);

    expect(memory.ownWork.size).toBe(0);
    expect(judgings.stored.size).toBe(0);
  });

  it('settles the newest judgment asked of the work with the judge’s verdict, and tells the calibration', async () => {
    await started('replay_live');

    await judging.judged(RunId.of('original_1'), VERDICT);
    await judging.failed(RunId.of('original_2'), 'unreadable');

    const [first, second] = [...memory.ownWork.values()];
    expect(first.verdict?.passes).toBe(false);
    expect(second).toMatchObject({ isPending: false, verdict: null });
    expect(
      owesOwnWork(
        await memory.ownWorkRepository.ofReplays([ReplayId.of('replay_live')]),
      ),
    ).toBe(false);
    expect(memory.ownWorkEvents.map((each) => each.kind)).toEqual([
      'own-work.judged',
      'own-work.judged',
    ]);
  });

  it('stops waiting on an earlier calibration’s judgment when a later one asks about the same work, and asks the judge again', async () => {
    await started('replay_before');
    await started('replay_after');

    const before = await memory.ownWorkRepository.ofReplays([
      ReplayId.of('replay_before'),
    ]);
    expect(before.map((each) => each.isPending)).toEqual([false, false]);
    expect(
      owesOwnWork(
        await memory.ownWorkRepository.ofReplays([ReplayId.of('replay_after')]),
      ),
    ).toBe(true);
    expect(judgings.stored.size).toBe(2);
  });

  it('deletes a deleted replay’s judgments, so a verdict that comes back later settles none', async () => {
    await started('replay_live');

    await judging.replayDeleted(ReplayId.of('replay_live'));
    await judging.judged(RunId.of('original_1'), VERDICT);

    expect(memory.ownWork.size).toBe(0);
    expect(memory.ownWorkEvents).toEqual([]);
  });
});
