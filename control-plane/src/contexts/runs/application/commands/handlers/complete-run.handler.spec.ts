import { CompleteRunHandler } from '@runs/application/commands/handlers/complete-run.handler';
import { CompleteRunCommand } from '@runs/application/commands/runner.commands';
import { runFilesFrom } from '@runs/application/ports/run-files.fake-spec';
import type {
  RunFileFacts,
  RunFileSource,
} from '@runs/application/ports/run-files.port';
import type { UsageLimitHoldsPort } from '@runs/application/ports/usage-limit-holds.port';
import { Run } from '@runs/domain/aggregates/run.aggregate';
import { claimer, orderedFor } from '@runs/domain/aggregates/run.fake-spec';
import { RunEnded } from '@runs/domain/events/run-ended.event';
import { RunHeldForUsageLimit } from '@runs/domain/events/run-held-for-usage-limit.event';
import { RunRequeued } from '@runs/domain/events/run-requeued.event';
import { RunSuspended } from '@runs/domain/events/run-suspended.event';
import { RunVersionConflictError } from '@runs/domain/exceptions/run-version-conflict.error';
import type { RunRepository } from '@runs/domain/repositories/run.repository';
import { ExitCode } from '@runs/domain/value-objects/exit-code.vo';
import { HandoverReport } from '@runs/domain/value-objects/handover-report.vo';
import { RunAttempt } from '@runs/domain/value-objects/run-attempt.vo';
import { RunOutcome } from '@runs/domain/value-objects/run-outcome.vo';
import { RunSpec } from '@runs/domain/value-objects/run-spec.vo';
import { UsageLimitHold } from '@runs/domain/value-objects/usage-limit-hold.vo';
import { UsageLimit } from '@runs/domain/value-objects/usage-limit.vo';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const FIRST = RunAttempt.of(RunId.of('run_1'), 1);

const NOW = new Date('2026-09-17T09:00:00.000Z');

const leased = () =>
  Run.enqueue({
    id: RunId.of('run_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    harness: HarnessId.of('dev'),
    ...orderedFor.holdingTurn('task_1', 0),
    spec: RunSpec.of({
      command: { executable: 'sh', args: [] },
      briefing: 'do the thing',
      handover: { options: [], noteLimit: 4_000 },
      resume: {},
    }),
  }).claim(claimer(RunnerId.of('runner_1')), NOW);

const attaching = (owner = 'requester') => {
  const asked: [string, readonly string[]][] = [];
  const taken: [string, readonly string[]][] = [];

  return {
    owner,
    asked,
    taken,
    uploadedBy: async (
      run: RunId,
      workspaceId: WorkspaceId,
      ids: readonly string[],
    ) => {
      asked.push([`${run.value}@${workspaceId.value}`, ids]);
      return ids.map((id) => ({
        id,
        name: `${id.replace('file_', '')}.png`,
        contentType: 'image/png',
        size: 3,
      }));
    },
    take: async (workspaceId: WorkspaceId, files: readonly RunFileFacts[]) =>
      void taken.push([workspaceId.value, files.map((each) => each.id)]),
  } as RunFileSource & {
    asked: [string, readonly string[]][];
    taken: [string, readonly string[]][];
  };
};

const holdsNoLimit = partial<UsageLimitHoldsPort>({
  lock: async () => {
    throw new Error('no usage limit was hit');
  },
});

const completing = (
  save: (run: Run) => Promise<void>,
  stored: {
    run?: () => Run;
    files?: RunFileSource;
    usageLimits?: UsageLimitHoldsPort;
  } = {},
) =>
  new CompleteRunHandler(
    partial<RunRepository>({
      findById: async () => (stored.run ? stored.run() : leased()),
      save,
    }),
    partial<TransactionPort>({
      inTransaction: <T>(work: () => Promise<T>) => work(),
    }),
    { now: () => NOW, sleep: async () => {} },
    stored.files ? runFilesFrom(stored.files) : runFilesFrom(),
    stored.usageLimits ?? holdsNoLimit,
  );

const chatRun = () =>
  Run.enqueue({
    id: RunId.of('run_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    harness: HarnessId.of('dev'),
    ...orderedFor.conversing('chat_1'),
    spec: RunSpec.of({
      command: { executable: 'sh', args: [] },
      briefing: 'do the thing',
      handover: { options: [], noteLimit: 4_000 },
      resume: {},
    }),
  }).claim(claimer(RunnerId.of('runner_1')), NOW);

describe('CompleteRunHandler', () => {
  const reviewing = new CompleteRunCommand(
    'run_1',
    'runner_1',
    0,
    false,
    undefined,
    {
      next: 'review',
      note: 'Which queue should I drain?',
      attachments: ['file_light'],
    },
    'session_1',
  );

  it('suspends a task run that hands over, changing nothing but the run, until its task decides the turn', async () => {
    const saved: Run[] = [];
    const files = attaching();

    await completing(async (run) => void saved.push(run), {
      files,
    }).execute(reviewing);

    expect(saved).toHaveLength(1);
    const run = saved[0];
    expect(run.state).toBe('suspended');
    expect(run.claimedBy).toBeNull();
    expect(run.turnAt(FIRST)?.state).toBe('pending');
    expect(run.turnAt(FIRST)?.report.session?.value).toBe('session_1');
    expect(
      run.turnAt(FIRST)?.report.handover?.attachments.map((each) => each.id),
    ).toEqual(['file_light']);
    expect(run.spec.value.resume).toEqual({
      sessionId: 'session_1',
      resumeSession: true,
    });
    expect(files.asked).toEqual([['run_1@ws_1', ['file_light']]]);
    expect(files.taken).toEqual([]);
    expect(run.pullEvents().some((each) => each instanceof RunSuspended)).toBe(
      true,
    );
  });

  it('keeps the run’s suggestion to close the task with its turn', async () => {
    const saved: Run[] = [];

    await completing(async (run) => void saved.push(run)).execute(
      new CompleteRunCommand('run_1', 'runner_1', 0, false, undefined, {
        next: 'review',
        note: 'The retry already exists.',
        suggest: 'done',
      }),
    );

    expect(saved[0]?.turnAt(FIRST)?.report.handover?.suggest).toBe('done');
  });

  it('suggests nothing where the run named no suggestion', async () => {
    const saved: Run[] = [];

    await completing(async (run) => void saved.push(run)).execute(reviewing);

    expect(saved[0]?.turnAt(FIRST)?.report.handover?.suggest).toBe('');
  });

  it('takes the files of a run that ends its turn at once, such as a chat’s', async () => {
    const files = attaching();

    await completing(async () => {}, { files, run: chatRun }).execute(
      reviewing,
    );

    expect(files.taken).toEqual([['ws_1', ['file_light']]]);
  });

  it('hands over no files for a requester that serves none', async () => {
    const saved: Run[] = [];
    const files = attaching('replays');

    await completing(async (run) => void saved.push(run), {
      files,
    }).execute(reviewing);

    expect(files.asked).toEqual([]);
    expect(
      saved[0]
        ?.turnAt(FIRST)
        ?.report.handover?.attachments.map((each) => each.id),
    ).toEqual([]);
  });

  it('takes no files from a turn that failed, and ends it at once', async () => {
    const saved: Run[] = [];
    const files = attaching();

    await completing(async (run) => void saved.push(run), {
      files,
    }).execute(
      new CompleteRunCommand('run_1', 'runner_1', 1, true, 'boom', {
        next: 'review',
        attachments: ['file_light'],
      }),
    );

    expect(files.asked).toEqual([]);
    expect(saved[0]?.state).toBe('failed');
  });

  it('refuses a second report of a turn whose run it suspended', async () => {
    const saved: Run[] = [];
    const suspended = () =>
      leased().reportTurn(
        RunnerId.of('runner_1'),
        RunOutcome.of({ exitCode: ExitCode.of(0), failed: false }),
        HandoverReport.none(),
        NOW,
      );

    await expect(
      completing(async (run) => void saved.push(run), {
        run: suspended,
      }).execute(reviewing),
    ).rejects.toThrow('Cannot hand over run run_1');
    expect(saved).toEqual([]);
  });

  it('keeps whether the run was stopped on what it ended with', async () => {
    const saved: Run[] = [];

    await completing(async (run) => void saved.push(run)).execute(
      new CompleteRunCommand(
        'run_1',
        'runner_1',
        130,
        false,
        undefined,
        null,
        null,
        true,
      ),
    );

    expect(saved[0]?.outcome?.stopped).toBe(true);
  });

  describe('a run its host stopped for running past its time', () => {
    const RUNNER = RunnerId.of('runner_1');
    const timedOut = new CompleteRunCommand(
      'run_1',
      'runner_1',
      -1,
      true,
      "Sandbox stopped at the host's time limit. Time limit: 2h0m0s",
      null,
      null,
      false,
      false,
      true,
    );
    const lastAttempt = () =>
      leased()
        .timedOut(RUNNER, NOW)
        .claim(claimer(RUNNER), NOW)
        .timedOut(RUNNER, NOW)
        .claim(claimer(RUNNER), NOW);

    it('goes back on the queue, as a run whose lease expired does', async () => {
      const saved: Run[] = [];

      await completing(async (run) => void saved.push(run)).execute(timedOut);

      expect(saved[0]?.state).toBe('queued');
    });

    it('is exhausted as timed out at its last attempt', async () => {
      const saved: Run[] = [];

      await completing(async (run) => void saved.push(run), {
        run: lastAttempt,
      }).execute(timedOut);

      expect(saved[0]?.outcome?.failure?.code).toBe('timed-out');
    });

    it('tries again when the run changed while it was told of its end, as by the lease its host was still renewing', async () => {
      const saved: Run[] = [];
      let tries = 0;

      await completing(async (run) => {
        tries += 1;
        if (tries === 1) {
          throw new RunVersionConflictError(run.id.value);
        }
        saved.push(run);
      }).execute(timedOut);

      expect(tries).toBe(2);
      expect(saved[0]?.state).toBe('queued');
    });
  });

  it('reports a run that changed while it was completing as a conflict', async () => {
    await expect(
      completing(async (run) => {
        throw new RunVersionConflictError(run.id.value);
      }).execute(new CompleteRunCommand('run_1', 'runner_1', 0, false)),
    ).rejects.toMatchObject({ kind: 'conflict' });
  });

  it('refuses a report from a runner that does not lease the run', async () => {
    await expect(
      completing(async () => {}).execute(
        new CompleteRunCommand('run_1', 'runner_2', 0, false, undefined, {
          next: 'deploy',
        }),
      ),
    ).rejects.toMatchObject({ kind: 'conflict' });
  });

  describe('when the harness account hits its usage limit', () => {
    const limited = new CompleteRunCommand(
      'run_1',
      'runner_1',
      1,
      true,
      "Internal error: You've hit your weekly limit · resets 3pm (UTC)",
    );

    const holding = (stored: UsageLimitHold | null = null) => {
      const holds: UsageLimitHold[] = [];

      return {
        holds,
        port: partial<UsageLimitHoldsPort>({
          lock: async () => stored,
          save: async (hold) => void holds.push(hold),
        }),
      };
    };

    it('puts the run back on the queue until the limit resets, without ending it or asking anyone', async () => {
      const saved: Run[] = [];
      const { port } = holding();

      await completing(async (run) => void saved.push(run), {
        usageLimits: port,
      }).execute(limited);

      expect(saved).toHaveLength(1);
      const run = saved[0];
      expect(run.state).toBe('queued');
      expect(run.hasEnded).toBe(false);
      expect(run.outcome).toBeNull();
      expect(run.claimedBy).toBeNull();
      expect(run.claimableAt(new Date('2026-09-17T14:59:59.000Z'))).toBe(false);
      expect(run.claimableAt(new Date('2026-09-17T15:00:00.000Z'))).toBe(true);
      expect(run.attempt.number).toBe(2);
      const events = run.pullEvents();
      expect(events.some((each) => each instanceof RunEnded)).toBe(false);
      expect(events.some((each) => each instanceof RunRequeued)).toBe(true);
      // The attempt leaves its runner and sandbox, so the run can return to its sandbox at the reset.
      const left = events.find((each) => each instanceof RunHeldForUsageLimit);
      expect(left?.attempt.number).toBe(1);
      expect(left?.resetsAt.toISOString()).toBe('2026-09-17T15:00:00.000Z');
    });

    it('holds every run of the harness in the workspace until the reset', async () => {
      const { holds, port } = holding();

      await completing(async () => {}, { usageLimits: port }).execute(limited);

      expect(holds).toHaveLength(1);
      expect(holds[0].workspaceId.value).toBe('ws_1');
      expect(holds[0].harness.value).toBe('dev');
      expect(holds[0].runId.value).toBe('run_1');
      expect(holds[0].since).toEqual(NOW);
      expect(holds[0].limit.resetsAt.toISOString()).toBe(
        '2026-09-17T15:00:00.000Z',
      );
    });

    it('moves a hold in force to the later reset, and keeps its start, its run and the message of the limit it keeps', async () => {
      const earlier = new Date('2026-09-17T08:00:00.000Z');
      const kept = UsageLimit.rehydrate({
        message: 'Claude AI usage limit reached',
        resetsAt: new Date('2026-09-18T15:00:00.000Z'),
        resetKnown: true,
      });
      const { holds, port } = holding(
        UsageLimitHold.started({
          workspaceId: WorkspaceId.of('ws_1'),
          harness: HarnessId.of('dev'),
          limit: kept,
          runId: RunId.of('run_0'),
          at: earlier,
        }),
      );

      await completing(async () => {}, { usageLimits: port }).execute(limited);

      expect(holds[0].limit).toBe(kept);
      expect(holds[0].since).toEqual(earlier);
      expect(holds[0].runId.value).toBe('run_0');
    });

    it('holds a chat’s run the same way, which would otherwise end at once', async () => {
      const saved: Run[] = [];
      const { holds, port } = holding();

      await completing(async (run) => void saved.push(run), {
        run: chatRun,
        usageLimits: port,
      }).execute(limited);

      expect(saved[0]?.state).toBe('queued');
      expect(holds).toHaveLength(1);
    });

    it('does not count the attempts it held as lost leases', () => {
      const limit = UsageLimit.foundIn(limited.message, NOW);
      const runner = RunnerId.of('runner_1');
      const reset = new Date('2026-09-17T15:00:00.000Z');

      if (!limit) {
        throw new Error('the limit was not recognised');
      }

      let run = leased();
      for (let each = 0; each < 3; each++) {
        run = run
          .heldForUsageLimit(runner, limit, NOW)
          .claim(claimer(runner), reset);
      }

      expect(run.attempt.number).toBe(4);
      expect(run.expireLease(new Date('2026-09-18T00:00:00.000Z')).state).toBe(
        'queued',
      );
    });

    it('still fails a run whose agent failed for another reason', async () => {
      const saved: Run[] = [];

      await completing(async (run) => void saved.push(run)).execute(
        new CompleteRunCommand(
          'run_1',
          'runner_1',
          1,
          true,
          'Internal error: API Error: 429 rate limit exceeded',
        ),
      );

      expect(saved[0]?.state).toBe('failed');
    });

    it('ends a run that was asked to stop, and still holds the others', async () => {
      const saved: Run[] = [];
      const { holds, port } = holding();

      await completing(async (run) => void saved.push(run), {
        run: () => leased().requestStop(NOW),
        usageLimits: port,
      }).execute(limited);

      expect(saved[0]?.hasEnded).toBe(true);
      expect(holds).toHaveLength(1);
    });
  });
});
