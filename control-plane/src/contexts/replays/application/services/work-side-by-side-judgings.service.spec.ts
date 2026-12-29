import {
  A_JUDGE,
  judgesReading,
} from '@replays/application/ports/judges.fake-spec';
import {
  FakePairJudge,
  InMemorySideBySideJudgings,
} from '@replays/application/services/judgings.fake-spec';
import { WorkSideBySideJudgings } from '@replays/application/services/work-side-by-side-judgings.service';
import { SideBySideJudging } from '@replays/domain/aggregates/side-by-side-judging.aggregate';
import { NOW } from '@replays/domain/replays.fake-spec';
import { InMemoryJudgeRefusals } from '@replays/domain/repositories/judge-refusal.fake-spec';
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
  purpose: 'insights.pair-judge',
  key: 'any',
};

const working = async (
  judge: FakePairJudge,
  at: () => Date = () => NOW,
  reading?: () => JudgeReading,
  judgedBy: string | null = null,
  refusals = new InMemoryJudgeRefusals(),
  needed: () => boolean = () => true,
) => {
  const judgings = new InMemorySideBySideJudgings();
  await judgings.add(
    SideBySideJudging.requested({
      runId: RunId.of('replay_1'),
      otherRunId: RunId.of('replay_2'),
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      criteria: JudgeCriteria.of({ claims: ['It drains.'] }),
      reference: RunId.of('original_1'),
      referenceStacks: ['cs_1'],
      judgedBy,
      now: NOW,
    }),
  );
  const work = new WorkSideBySideJudgings(
    judgings,
    judge,
    { comparisonNeeded: async () => needed() },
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
    judging: await judgings.of(RunId.of('replay_1'), RunId.of('replay_2')),
  };
};

describe('WorkSideBySideJudgings', () => {
  it('holds the judging, asking for no session, while the team has no judge', async () => {
    const judge = new FakePairJudge();

    const { judging } = await working(
      judge,
      () => NOW,
      () => ({
        status: 'unset',
      }),
    );

    expect(judge.orders).toHaveLength(0);
    expect(judging?.job?.nextAttemptAt).toEqual(
      new Date(NOW.getTime() + HOLD_MS),
    );
  });

  it('runs every pass on the team’s judge', async () => {
    const judge = new FakePairJudge();

    await working(judge);

    expect(judge.orders[0]?.judge).toBe(A_JUDGE);
  });

  it('asks for the judging sessions of the judging’s round', async () => {
    const judge = new FakePairJudge();

    await working(judge);

    expect(judge.orders[0]?.round).toMatchObject({
      runId: RunId.of('replay_1'),
      otherRunId: RunId.of('replay_2'),
      attempt: 1,
    });
  });

  it('wakes the judging that waits on a settled session', async () => {
    const judge = new FakePairJudge();
    judge.awaiting = true;
    const later = new Date(NOW.getTime() + 1_000);
    let now = NOW;
    const { work, judgings } = await working(judge, () => now);
    judge.settledRound = judge.orders[0]?.round ?? null;
    now = later;

    await work.sessionSettled(SESSION);

    expect(
      (await judgings.of(RunId.of('replay_1'), RunId.of('replay_2')))?.job
        ?.nextAttemptAt,
    ).toEqual(later);
  });

  it('waits for the judging sessions without spending the attempt', async () => {
    const judge = new FakePairJudge();
    judge.awaiting = true;

    const { judging } = await working(judge);

    expect(judging?.hasPendingJob).toBe(true);
    expect(judging?.job?.attempts).toBe(0);
    expect(judging?.job?.nextAttemptAt).toEqual(
      new Date(NOW.getTime() + WAIT_MS),
    );
  });
  it('stamps an unnamed judging with the team’s judge at its first session', async () => {
    const judge = new FakePairJudge();

    const { judging } = await working(judge, () => NOW, undefined);

    expect(judging?.judgedBy).toBe(A_JUDGE.identity);
  });

  it('ends a judging asked of another judge, never judged by the team’s new one', async () => {
    const judge = new FakePairJudge();

    const { judging } = await working(
      judge,
      () => NOW,
      undefined,
      'another judge',
    );

    expect(judge.orders).toHaveLength(0);
    expect(judging?.failure?.code).toBe('judge-changed');
  });

  describe('a comparison nobody reads any more', () => {
    const unneeded = (
      judge: FakePairJudge,
      reading?: () => JudgeReading,
      needed: () => boolean = () => false,
      at: () => Date = () => NOW,
    ) => working(judge, at, reading, null, undefined, needed);

    it('asks for no session and ends', async () => {
      const judge = new FakePairJudge();

      const { judging } = await unneeded(judge);

      expect(judge.withdrawn.map((each) => each.round.attempt)).toEqual([1]);
      expect(judge.withdrawn[0]).toMatchObject({
        workspaceId: 'ws_1',
        judge: A_JUDGE,
      });
      expect(judge.orders).toHaveLength(0);
      expect(judging?.hasPendingJob).toBe(false);
      expect(judging?.failure?.code).toBe('stopped-before-judging');
    });

    it('takes back the sessions of every try, also of a server that died after it asked', async () => {
      const judge = new FakePairJudge();
      judge.awaiting = true;
      let needed = true;
      let now = NOW;
      const { work, judgings } = await unneeded(
        judge,
        undefined,
        () => needed,
        () => now,
      );
      now = new Date(NOW.getTime() + WAIT_MS);
      const waiting = await judgings.nextDueJob(now);
      await judgings.save(present(waiting).leaseJob(now));
      needed = false;
      now = new Date(now.getTime() + JOB_LEASE_MS);

      await work.processDue();
      await work.idle();

      expect(judge.withdrawn.map((each) => each.round.attempt)).toEqual([1, 2]);
      expect(judge.orders).toHaveLength(1);
      expect(
        (await judgings.of(RunId.of('replay_1'), RunId.of('replay_2')))?.failure
          ?.code,
      ).toBe('stopped-before-judging');
    });

    it('goes on while runners have both of its judges', async () => {
      const judge = new FakePairJudge();
      judge.underWay = true;
      judge.awaiting = true;

      const { judging } = await unneeded(judge);

      expect(judge.orders).toHaveLength(1);
      expect(judging?.failure).toBeNull();
      expect(judging?.job?.nextAttemptAt).toEqual(
        new Date(NOW.getTime() + WAIT_MS),
      );
    });

    it('is held, as any other, without a judge that can judge', async () => {
      const judge = new FakePairJudge();

      const { judging } = await unneeded(judge, () => ({ status: 'unset' }));

      expect(judge.withdrawn).toEqual([]);
      expect(judging?.job?.nextAttemptAt).toEqual(
        new Date(NOW.getTime() + HOLD_MS),
      );
    });
  });

  it('takes no session back that is still needed', async () => {
    const judge = new FakePairJudge();

    await working(judge);

    expect(judge.withdrawn).toEqual([]);
  });
});
