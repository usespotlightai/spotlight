import {
  A_JUDGE,
  A_JUDGE_PROFILE,
  judgesReading,
} from '@replays/application/ports/judges.fake-spec';
import {
  FakeChangeJudge,
  InMemoryChangeJudgings,
} from '@replays/application/services/judgings.fake-spec';
import { WorkChangeJudgings } from '@replays/application/services/work-change-judgings.service';
import { ChangeJudging } from '@replays/domain/aggregates/change-judging.aggregate';
import { NOW } from '@replays/domain/replays.fake-spec';
import { InMemoryJudgeRefusals } from '@replays/domain/repositories/judge-refusal.fake-spec';
import { ChangeJudgingRound } from '@replays/domain/value-objects/change-judging-round.vo';
import { judgeStampOf } from '@replays/domain/value-objects/team-judge.vo';
import type { JudgeReading } from '@replays/domain/value-objects/team-judge.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { telemetryInMemory } from '@shared-kernel/application/ports/telemetry.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import {
  HOLD_MS,
  JOB_LEASE_MS,
  WAIT_MS,
} from '@shared-kernel/domain/value-objects/pending-job.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const logger: LoggerPort = {
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
};

const SESSION = {
  workspaceId: 'ws_1',
  purpose: 'replays.change-judge',
  key: 'any',
};

const working = async (
  judge: FakeChangeJudge,
  at: () => Date = () => NOW,
  atCeiling: () => boolean = () => false,
  reading?: () => JudgeReading,
  judgedBy: string | null = null,
  refusals = new InMemoryJudgeRefusals(),
  needed: () => boolean = () => true,
) => {
  const judgings = new InMemoryChangeJudgings();
  await judgings.add(
    ChangeJudging.requested({
      runId: RunId.of('replay_1'),
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      criteria: JudgeCriteria.of({ claims: ['It drains.'] }),
      reference: RunId.of('original_1'),
      referenceStacks: ['cs_1'],
      judgedBy,
      now: NOW,
    }),
  );
  const work = new WorkChangeJudgings(
    judgings,
    judge,
    {
      judgingAtCeiling: async () => (atCeiling() ? 'stops' : 'judges'),
    },
    { needed: async () => needed() },
    judgesReading(reading),
    refusals,
    { now: at, sleep: async () => {} },
    { inTransaction: (run) => run() },
    logger,
    { report: () => undefined },
    telemetryInMemory(),
  );

  await work.processDue();
  await work.idle();

  return {
    work,
    judgings,
    judging: await judgings.of(RunId.of('replay_1'), 1),
  };
};

describe('WorkChangeJudgings', () => {
  it('runs the session on the team’s judge', async () => {
    const judge = new FakeChangeJudge();

    await working(judge);

    expect(judge.orders[0]?.judge).toBe(A_JUDGE);
  });

  it('holds the judging, asking for no session, while the team has no judge', async () => {
    const judge = new FakeChangeJudge();

    const { judging } = await working(
      judge,
      () => NOW,
      () => false,
      () => ({
        status: 'unset',
      }),
    );

    expect(judge.orders).toHaveLength(0);
    expect(judging?.job?.attempts).toBe(0);
    expect(judging?.job?.nextAttemptAt).toEqual(
      new Date(NOW.getTime() + HOLD_MS),
    );
    expect(judging?.job?.exhausted).toBe(false);
  });

  it('holds the judging while the team’s judge cannot run', async () => {
    const judge = new FakeChangeJudge();

    await working(
      judge,
      () => NOW,
      () => false,
      () => ({
        status: 'unusable',
        judge: A_JUDGE,
        reason: "The judge's profile careful is missing.",
      }),
    );

    expect(judge.orders).toHaveLength(0);
  });

  it('asks for the judging session of the judging’s round', async () => {
    const judge = new FakeChangeJudge();

    await working(judge);

    expect(judge.orders[0]?.round).toMatchObject({
      runId: RunId.of('replay_1'),
      judging: 1,
      attempt: 1,
    });
  });

  it('wakes the judging that waits on a settled session, and leaves one of another workspace alone', async () => {
    const judge = new FakeChangeJudge();
    judge.awaiting = true;
    const later = new Date(NOW.getTime() + 1_000);
    let now = NOW;
    const { work, judgings } = await working(judge, () => now);
    judge.settledRound = judge.orders[0]?.round ?? null;
    now = later;

    await work.sessionSettled({ ...SESSION, workspaceId: 'ws_2' });
    const untouched = await judgings.of(RunId.of('replay_1'), 1);
    await work.sessionSettled(SESSION);
    await work.sessionSettled(SESSION);
    const woken = await judgings.of(RunId.of('replay_1'), 1);

    expect(untouched?.job?.nextAttemptAt).toEqual(
      new Date(NOW.getTime() + WAIT_MS),
    );
    expect(woken?.job?.nextAttemptAt).toEqual(later);
    expect(woken?.version).toBe((untouched?.version ?? 0) + 1);
  });

  it('starts no judge session once its replay or search reached its ceiling, and ends the judging stopped (R11-P1-78)', async () => {
    const judge = new FakeChangeJudge();

    const { judging } = await working(
      judge,
      () => NOW,
      () => true,
    );

    expect(judge.orders).toHaveLength(0);
    expect(judging?.hasPendingJob).toBe(false);
    expect(judging?.failure?.code).toBe('stopped-before-judging');
  });

  it('lets a session already asked for finish after the ceiling is reached (R11-P1-78)', async () => {
    const judge = new FakeChangeJudge();
    judge.awaiting = true;
    let now = NOW;
    let atCeiling = false;
    const { work, judgings } = await working(
      judge,
      () => now,
      () => atCeiling,
    );
    judge.settledRound = judge.orders[0]?.round ?? null;
    judge.awaiting = false;
    judge.answer = {
      judged: true,
      reference: true,
      claimResults: [true],
      inapplicable: [],
      reasons: [],
      guidance: null,
      model: 'opus',
      question: 'change',
    };
    atCeiling = true;
    now = new Date(NOW.getTime() + 1_000);

    await work.sessionSettled(SESSION);
    await work.processDue();
    await work.idle();

    expect(judge.orders).toHaveLength(2);
    expect((await judgings.of(RunId.of('replay_1'), 1))?.judgedAt).toEqual(now);
  });

  it('waits for the judging session without spending the attempt', async () => {
    const judge = new FakeChangeJudge();
    judge.awaiting = true;

    const { judging } = await working(judge);

    expect(judging?.hasPendingJob).toBe(true);
    expect(judging?.job?.attempts).toBe(0);
    expect(judging?.job?.nextAttemptAt).toEqual(
      new Date(NOW.getTime() + WAIT_MS),
    );
  });
  it('stamps an unnamed judging with the team’s judge at its first session', async () => {
    const judge = new FakeChangeJudge();

    const { judging } = await working(
      judge,
      () => NOW,
      () => false,
      undefined,
    );

    expect(judging?.judgedBy).toBe(A_JUDGE.identity);
  });

  it('ends a judging asked of another judge, never judged by the team’s new one', async () => {
    const judge = new FakeChangeJudge();

    const { judging } = await working(
      judge,
      () => NOW,
      () => false,
      undefined,
      'another judge',
    );

    expect(judge.orders).toHaveLength(0);
    expect(judging?.failure?.code).toBe('judge-changed');
  });
  it('holds the judging and records the refusal when runs refuse the judge’s run, never failing it', async () => {
    const judge = new FakeChangeJudge();
    judge.refusing = true;
    const refusals = new InMemoryJudgeRefusals();

    const { judging } = await working(
      judge,
      () => NOW,
      () => false,
      undefined,
      null,
      refusals,
    );

    expect(judging?.failure).toBeNull();
    expect(judging?.job?.nextAttemptAt).toEqual(
      new Date(NOW.getTime() + HOLD_MS),
    );
    expect((await refusals.ofTeam(TeamId.of('team_1')))?.stamp).toBe(
      judgeStampOf(A_JUDGE, A_JUDGE_PROFILE),
    );
  });

  describe('a judging nobody needs any more', () => {
    const unneeded = (
      judge: FakeChangeJudge,
      reading?: () => JudgeReading,
      needed: () => boolean = () => false,
      at: () => Date = () => NOW,
    ) =>
      working(
        judge,
        at,
        () => false,
        reading,
        null,
        new InMemoryJudgeRefusals(),
        needed,
      );

    it('takes its session back and ends, though it awaits none', async () => {
      const judge = new FakeChangeJudge();

      const { judging } = await unneeded(judge);

      expect(judge.withdrawn).toEqual([
        {
          workspaceId: 'ws_1',
          judge: A_JUDGE,
          judgeProfile: A_JUDGE_PROFILE,
          round: ChangeJudgingRound.of({
            runId: RunId.of('replay_1'),
            judging: 1,
            attempt: 1,
          }),
        },
      ]);
      expect(judge.orders).toHaveLength(0);
      expect(judging?.hasPendingJob).toBe(false);
      expect(judging?.failure?.code).toBe('stopped-before-judging');
    });

    it('ends the one that waits for a judge no runner took', async () => {
      const judge = new FakeChangeJudge();
      judge.awaiting = true;
      let needed = true;
      let now = NOW;
      const { work, judgings } = await unneeded(
        judge,
        undefined,
        () => needed,
        () => now,
      );
      needed = false;
      now = new Date(NOW.getTime() + WAIT_MS);

      await work.processDue();
      await work.idle();

      expect(judge.withdrawn).toHaveLength(1);
      expect(judge.orders).toHaveLength(1);
      expect((await judgings.of(RunId.of('replay_1'), 1))?.failure?.code).toBe(
        'stopped-before-judging',
      );
    });

    it('looks again while its judge may still answer', async () => {
      const judge = new FakeChangeJudge();
      judge.underWay = true;
      judge.awaiting = true;

      const { judging } = await unneeded(judge);

      expect(judge.orders).toHaveLength(1);
      expect(judging?.failure).toBeNull();
      expect(judging?.job?.attempts).toBe(0);
      expect(judging?.job?.nextAttemptAt).toEqual(
        new Date(NOW.getTime() + WAIT_MS),
      );
    });

    it('goes on to its verdict when a runner took its judge', async () => {
      const judge = new FakeChangeJudge();
      judge.underWay = true;

      const { judging } = await unneeded(judge);

      expect(judge.orders).toHaveLength(1);
      expect(judging?.failure?.code).not.toBe('stopped-before-judging');
    });

    it('takes back the session of a server that died after it asked for it', async () => {
      const judge = new FakeChangeJudge();
      judge.awaiting = true;
      let needed = true;
      let now = NOW;
      const { work, judgings } = await unneeded(
        judge,
        undefined,
        () => needed,
        () => now,
      );
      const asked = present(await judgings.of(RunId.of('replay_1'), 1));
      // Leased, and never saved after.
      now = new Date(NOW.getTime() + WAIT_MS);
      await judgings.save(asked.leaseJob(now));
      needed = false;
      now = new Date(now.getTime() + JOB_LEASE_MS);

      await work.processDue();
      await work.idle();

      expect(judge.withdrawn.map((each) => each.round.attempt)).toEqual([1, 2]);
      expect(judge.orders).toHaveLength(1);
      expect((await judgings.of(RunId.of('replay_1'), 1))?.failure?.code).toBe(
        'stopped-before-judging',
      );
    });

    it('takes its session back, or lets it finish, also at the ceiling of its replay', async () => {
      const atCeiling = async (underWay: boolean) => {
        const judge = new FakeChangeJudge();
        judge.underWay = underWay;
        judge.awaiting = true;
        const { judging } = await working(
          judge,
          () => NOW,
          () => true,
          undefined,
          null,
          new InMemoryJudgeRefusals(),
          () => false,
        );

        return [judge.withdrawn.length, judging?.failure?.code ?? null];
      };

      expect(await atCeiling(false)).toEqual([1, 'stopped-before-judging']);
      expect(await atCeiling(true)).toEqual([1, null]);
    });

    it('is held, as any other, without a judge that can judge: its own may be under way', async () => {
      const judge = new FakeChangeJudge();

      const { judging } = await unneeded(judge, () => ({ status: 'unset' }));

      expect(judge.withdrawn).toEqual([]);
      expect(judging?.failure).toBeNull();
      expect(judging?.job?.nextAttemptAt).toEqual(
        new Date(NOW.getTime() + HOLD_MS),
      );
    });

    it('takes no session back that is still needed', async () => {
      const judge = new FakeChangeJudge();

      await working(judge);

      expect(judge.withdrawn).toEqual([]);
    });
  });
});
