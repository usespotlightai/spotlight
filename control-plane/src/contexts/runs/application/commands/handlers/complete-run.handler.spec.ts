import { CompleteRunHandler } from '@runs/application/commands/handlers/complete-run.handler';
import { CompleteRunCommand } from '@runs/application/commands/runner.commands';
import { runFilesFrom } from '@runs/application/ports/run-files.fake-spec';
import type {
  RunFileFacts,
  RunFileSource,
} from '@runs/application/ports/run-files.port';
import type { EgressSecretFetches } from '@runs/application/services/egress-secret-fetches.service';
import type { HarnessHolds } from '@runs/application/services/harness-holds.service';
import type { HeldHarnessKeys } from '@runs/application/services/held-harness-keys.service';
import { Run } from '@runs/domain/aggregates/run.aggregate';
import { claimer, orderedFor } from '@runs/domain/aggregates/run.fake-spec';
import { RunSuspended } from '@runs/domain/events/run-suspended.event';
import { RunVersionConflictError } from '@runs/domain/exceptions/run-version-conflict.error';
import type { RunRepository } from '@runs/domain/repositories/run.repository';
import { ExitCode } from '@runs/domain/value-objects/exit-code.vo';
import { HandoverReport } from '@runs/domain/value-objects/handover-report.vo';
import { RunAttempt } from '@runs/domain/value-objects/run-attempt.vo';
import { RunOutcome } from '@runs/domain/value-objects/run-outcome.vo';
import { RunSpec } from '@runs/domain/value-objects/run-spec.vo';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const FIRST = RunAttempt.of(RunId.of('run_1'), 1);

const NOW = new Date('2026-09-17T09:00:00.000Z');
const RESET = new Date('2026-09-17T14:20:00.000Z');

const leased = (wearing: readonly string[] = []) =>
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
    }).wearingHarnessKeys(wearing.map((each) => SecretName.of(each))),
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

// What Claude Code says once egress refuses the key that the operator no longer lets the run use.
const REFUSED_BY_EGRESS =
  'Failed to authenticate. API Error: 403 Egress did not send this request to api.anthropic.com, because Spotlight does not let this run use secret CLAUDE_CODE_OAUTH_TOKEN. Reason: The operator of this deployment does not let the platform pool use secrets now.';

const completing = (
  save: (run: Run) => Promise<void>,
  stored: {
    run?: () => Run;
    files?: RunFileSource;
    holds?: HarnessHolds;
    heldKeys?: readonly string[];
    mayInject?: boolean;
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
    {
      showsAUsageLimit: (message) => message.includes('usage limit'),
      showsARefusalByEgress: (message) =>
        message.includes('Egress does not know this sandbox'),
      showsARejectedCredential: (message) =>
        message.includes('Failed to authenticate') || message.includes('401'),
      usageLimitResetIn: (message) =>
        message.includes('resets') ? RESET : null,
    },
    {
      showsAPassingFetchFailure: (message) =>
        message.includes('returned error: 403'),
    },
    stored.holds ??
      partial<HarnessHolds>({
        isRetryProbe: async () => false,
        struck: async () => {},
        ranPast: async () => {},
        unprobedBy: async () => {},
      }),
    partial<HeldHarnessKeys>({
      of: async () =>
        (stored.heldKeys ?? []).map((each) => SecretName.of(each)),
    }),
    partial<EgressSecretFetches>({
      leasedBy: async () => {
        const run = stored.run ? stored.run() : leased();

        return {
          run,
          attempt: run.attempt,
          injectedSecrets: run.spec.injectedSecrets.map((each) => each.value),
        };
      },
      mayInjectFor: async () => stored.mayInject ?? true,
    }),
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
    'ended',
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
      asked: { next: 'review', note: 'Which queue should I drain?' },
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
      new CompleteRunCommand('run_1', 'runner_1', 0, 'ended', undefined, {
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
      new CompleteRunCommand('run_1', 'runner_1', 1, 'failed', 'boom', {
        next: 'review',
        attachments: ['file_light'],
      }),
    );

    expect(files.asked).toEqual([]);
    expect(saved[0]?.state).toBe('failed');
  });

  it('fails a run as usage-limited when its harness’s message says the runner hit its usage limit, and as exited otherwise (R10-36)', async () => {
    const failedWith = async (message: string) => {
      const saved: Run[] = [];

      await completing(async (run) => void saved.push(run), {
        run: chatRun,
      }).execute(
        new CompleteRunCommand('run_1', 'runner_1', 1, 'failed', message),
      );

      return saved[0]?.outcome?.failure?.code;
    };

    expect(await failedWith('Claude AI usage limit reached')).toBe(
      'usage-limited',
    );
    expect(await failedWith('API Error: 401 Invalid bearer token')).toBe(
      'credential-rejected',
    );
    expect(await failedWith('boom')).toBe('exited');
  });

  it('holds the harness until the limit resets and puts a task’s run back on the queue to wait it out (R11-P3-4)', async () => {
    const saved: Run[] = [];
    const limited: [string, string, Date | null, Date][] = [];

    await completing(async (run) => void saved.push(run), {
      holds: partial<HarnessHolds>({
        isRetryProbe: async () => false,
        struck: async (at, cause, resetsAt, now) =>
          void limited.push([at.harness.value, cause, resetsAt, now]),
        ranPast: async () => {},
      }),
    }).execute(
      new CompleteRunCommand(
        'run_1',
        'runner_1',
        1,
        'failed',
        'Claude AI usage limit reached · resets 2:20pm (UTC)',
      ),
    );

    expect(limited).toEqual([['dev', 'usage-limit', RESET, NOW]]);
    expect(saved[0]?.state).toBe('queued');
    expect(saved[0]?.heldAttempts.map((each) => each.number)).toEqual([1]);
  });

  it('puts the run a person’s retry let through back on the queue at no cost when it meets the limit again (R11-P3-91)', async () => {
    const saved: Run[] = [];
    const limited: string[] = [];

    await completing(async (run) => void saved.push(run), {
      holds: partial<HarnessHolds>({
        isRetryProbe: async () => true,
        struck: async (at, cause) => void limited.push(cause),
        ranPast: async () => {},
      }),
    }).execute(
      new CompleteRunCommand(
        'run_1',
        'runner_1',
        1,
        'failed',
        'Claude AI usage limit reached · resets 2:20pm (UTC)',
      ),
    );

    expect(limited).toEqual(['usage-limit']);
    expect(saved[0]?.state).toBe('queued');
    expect(saved[0]?.heldAttempts).toEqual([]);
    expect(saved[0]?.retryProbeAttempts.map((each) => each.number)).toEqual([
      1,
    ]);
  });

  it('holds the harness when the provider rejected the runner’s credential, and puts a task’s run back on the queue to wait it out (R11-P3-14)', async () => {
    const saved: Run[] = [];
    const struck: [string, string, Date | null][] = [];

    await completing(async (run) => void saved.push(run), {
      holds: partial<HarnessHolds>({
        isRetryProbe: async () => false,
        struck: async (at, cause, resetsAt) =>
          void struck.push([at.harness.value, cause, resetsAt]),
        ranPast: async () => {},
      }),
    }).execute(
      new CompleteRunCommand(
        'run_1',
        'runner_1',
        1,
        'failed',
        'Authentication required: Failed to authenticate. API Error: 401 Invalid bearer token',
      ),
    );

    expect(struck).toEqual([['dev', 'rejected-credential', null]]);
    expect(saved[0]?.state).toBe('queued');
    expect(saved[0]?.heldAttempts.map((each) => each.number)).toEqual([1]);
  });

  it.each([
    ['holds no key', [], [], true],
    [
      'holds a key the run wore',
      ['CLAUDE_CODE_OAUTH_TOKEN'],
      ['CLAUDE_CODE_OAUTH_TOKEN'],
      true,
    ],
    [
      'holds a key the run did not wear',
      ['CLAUDE_CODE_OAUTH_TOKEN'],
      [],
      false,
    ],
  ])(
    'holds the harness for a rejected credential only when every run shares the key: the workspace %s (R11-P2-129)',
    async (_, heldKeys, wearing, holds) => {
      const saved: Run[] = [];
      const struck: string[] = [];
      const unprobed: string[] = [];

      await completing(async (run) => void saved.push(run), {
        run: () => leased(wearing),
        heldKeys,
        holds: partial<HarnessHolds>({
          isRetryProbe: async () => false,
          struck: async (_at, cause) => void struck.push(cause),
          unprobedBy: async (run, by) =>
            void unprobed.push(`${run.id.value} on ${by?.value}`),
          ranPast: async () => {},
        }),
      }).execute(
        new CompleteRunCommand(
          'run_1',
          'runner_1',
          1,
          'failed',
          'Authentication required: Failed to authenticate. API Error: 401 Invalid bearer token',
        ),
      );

      expect(struck).toEqual(holds ? ['rejected-credential'] : []);
      expect(unprobed).toEqual(holds ? [] : ['run_1 on runner_1']);
      expect(saved[0]?.state).toBe(holds ? 'queued' : 'failed');
      expect(saved[0]?.outcome?.failure?.code).toBe(
        holds ? undefined : 'credential-rejected',
      );
    },
  );

  it('frees the probe and fails the run a hold let through when the credential rejected was its runner’s own (R11-P2-129)', async () => {
    const saved: Run[] = [];
    const struck: string[] = [];
    const unprobed: string[] = [];

    await completing(async (run) => void saved.push(run), {
      heldKeys: ['CLAUDE_CODE_OAUTH_TOKEN'],
      holds: partial<HarnessHolds>({
        isRetryProbe: async () => true,
        struck: async (_at, cause) => void struck.push(cause),
        unprobedBy: async (run, by) =>
          void unprobed.push(`${run.id.value} on ${by?.value}`),
        ranPast: async () => {},
      }),
    }).execute(
      new CompleteRunCommand(
        'run_1',
        'runner_1',
        1,
        'failed',
        'Authentication required: Failed to authenticate. API Error: 401 Invalid bearer token',
      ),
    );

    expect(struck).toEqual([]);
    expect(unprobed).toEqual(['run_1 on runner_1']);
    expect(saved[0]?.state).toBe('failed');
    expect(saved[0]?.retryProbeAttempts).toEqual([]);
  });

  it.each([
    ['of the workspace', ['CLAUDE_CODE_OAUTH_TOKEN']],
    ['of a workspace that holds none now', []],
  ])(
    'puts a run whose harness egress refused the key %s back on the queue, with no hold for a rejected credential, and lets the next run through one',
    async (_, heldKeys) => {
      const saved: Run[] = [];
      const holds: string[] = [];

      await completing(async (run) => void saved.push(run), {
        run: () => leased(['CLAUDE_CODE_OAUTH_TOKEN']),
        heldKeys,
        mayInject: false,
        holds: partial<HarnessHolds>({
          isRetryProbe: async () => false,
          struck: async (_at, cause) => void holds.push(cause),
          unprobedBy: async (run, by) =>
            void holds.push(`unprobed ${run.id.value} on ${by?.value}`),
          ranPast: async () => void holds.push('ran past'),
        }),
      }).execute(
        new CompleteRunCommand(
          'run_1',
          'runner_1',
          1,
          'failed',
          REFUSED_BY_EGRESS,
        ),
      );

      expect(holds).toEqual(['unprobed run_1 on runner_1']);
      expect(saved[0]?.state).toBe('queued');
      expect(saved[0]?.heldAttempts.map((each) => each.number)).toEqual([1]);
    },
  );

  it('puts the run a person’s retry let through back on the queue at no cost when egress refused its harness the key', async () => {
    const saved: Run[] = [];

    await completing(async (run) => void saved.push(run), {
      run: () => leased(['CLAUDE_CODE_OAUTH_TOKEN']),
      mayInject: false,
      holds: partial<HarnessHolds>({
        isRetryProbe: async () => true,
        unprobedBy: async () => {},
      }),
    }).execute(
      new CompleteRunCommand(
        'run_1',
        'runner_1',
        1,
        'failed',
        REFUSED_BY_EGRESS,
      ),
    );

    expect(saved[0]?.state).toBe('queued');
    expect(saved[0]?.heldAttempts).toEqual([]);
    expect(saved[0]?.retryProbeAttempts.map((each) => each.number)).toEqual([
      1,
    ]);
  });

  it.each([
    ['waits on the queue', false, 'queued', undefined, 'unprobed'],
    ['fails in its own work', true, 'failed', 'exited', 'ran past'],
  ])(
    'a run that egress turned away %s when its runner may use its secrets: %s',
    async (_, mayInject, state, failure, hold) => {
      const saved: Run[] = [];
      const holds: string[] = [];

      await completing(async (run) => void saved.push(run), {
        run: () => leased(['CLAUDE_CODE_OAUTH_TOKEN']),
        mayInject,
        holds: partial<HarnessHolds>({
          isRetryProbe: async () => false,
          struck: async (_at, cause) => void holds.push(cause),
          unprobedBy: async () => void holds.push('unprobed'),
          ranPast: async () => void holds.push('ran past'),
        }),
      }).execute(
        new CompleteRunCommand(
          'run_1',
          'runner_1',
          1,
          'failed',
          'API Error: 407 Egress does not know this sandbox.',
        ),
      );

      expect(saved[0]?.state).toBe(state);
      expect(saved[0]?.outcome?.failure?.code).toBe(failure);
      expect(holds).toEqual([hold]);
    },
  );

  it('ends a run that waits for nothing as not allowed its secrets once egress refused its harness the key', async () => {
    const saved: Run[] = [];

    await completing(async (run) => void saved.push(run), {
      run: chatRun,
      mayInject: false,
    }).execute(
      new CompleteRunCommand(
        'run_1',
        'runner_1',
        1,
        'failed',
        REFUSED_BY_EGRESS,
      ),
    );

    expect(saved[0]?.state).toBe('failed');
    expect(saved[0]?.outcome?.failure?.code).toBe('secrets-not-allowed');
    expect(saved[0]?.outcome?.detail).toBe(REFUSED_BY_EGRESS);
  });

  it('still holds the harness for the same message while the runner may use the secrets, and lifts the hold for a run that failed in its own work after the permission went', async () => {
    const holdsAfter = async (mayInject: boolean, message: string) => {
      const holds: string[] = [];

      await completing(async () => {}, {
        run: () => leased(['CLAUDE_CODE_OAUTH_TOKEN']),
        mayInject,
        holds: partial<HarnessHolds>({
          isRetryProbe: async () => false,
          struck: async (_at, cause) => void holds.push(cause),
          unprobedBy: async () => void holds.push('unprobed'),
          ranPast: async () => void holds.push('ran past'),
        }),
      }).execute(
        new CompleteRunCommand('run_1', 'runner_1', 1, 'failed', message),
      );

      return holds;
    };

    expect(await holdsAfter(true, REFUSED_BY_EGRESS)).toEqual([
      'rejected-credential',
    ]);
    expect(await holdsAfter(false, 'boom')).toEqual(['ran past']);
  });

  it('lifts a hold the run let through when it ends past the limit (R11-P3-4)', async () => {
    const ranPast: string[] = [];

    await completing(async () => {}, {
      holds: partial<HarnessHolds>({
        isRetryProbe: async () => false,
        struck: async () => {},
        ranPast: async (run) => void ranPast.push(run.id.value),
      }),
    }).execute(new CompleteRunCommand('run_1', 'runner_1', 0, 'ended'));

    expect(ranPast).toEqual(['run_1']);
  });

  it('lifts a hold when the run let through was stopped after its agent started (R11-P3-4)', async () => {
    const ranPast: string[] = [];

    await completing(async () => {}, {
      holds: partial<HarnessHolds>({
        isRetryProbe: async () => false,
        ranPast: async (run) => void ranPast.push(run.id.value),
      }),
    }).execute(new CompleteRunCommand('run_1', 'runner_1', 130, 'stopped'));

    expect(ranPast).toEqual(['run_1']);
  });

  it.each([
    [
      'could not fetch',
      'setup-failed',
      'The requested URL returned error: 403',
    ],
    ['failed its setup', 'setup-failed', 'no checkout'],
    ['was stopped before its agent started', 'stopped', undefined],
    ['could not start its agent', 'failed', 'sh: not found'],
  ])(
    'lets the next run through a hold when the one let through %s (R11-P3-4)',
    async (_, ending, message) => {
      const ranPast: string[] = [];
      const unprobed: string[] = [];

      await completing(async () => {}, {
        holds: partial<HarnessHolds>({
          isRetryProbe: async () => false,
          unprobedBy: async (run, by) =>
            void unprobed.push(`${run.id.value} on ${by?.value}`),
          ranPast: async (run) => void ranPast.push(run.id.value),
        }),
      }).execute(
        new CompleteRunCommand('run_1', 'runner_1', -1, ending, message),
      );

      expect(ranPast).toEqual([]);
      expect(unprobed).toEqual(['run_1 on runner_1']);
    },
  );

  it('puts a run back on the queue when its runner says GitHub refused the fetch, and fails one whose setup failed otherwise (R11-P3-1)', async () => {
    const setupFailedWith = async (message: string) => {
      const saved: Run[] = [];

      await completing(async (run) => void saved.push(run)).execute(
        new CompleteRunCommand(
          'run_1',
          'runner_1',
          -1,
          'setup-failed',
          message,
        ),
      );

      return saved[0];
    };

    const refused = await setupFailedWith(
      'prepare: git fetch in api: The requested URL returned error: 403',
    );

    expect(refused.state).toBe('queued');
    expect(refused.unfetchedAttempts.map((each) => each.number)).toEqual([1]);
    expect((await setupFailedWith('no checkout')).outcome?.failure?.code).toBe(
      'unprepared',
    );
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
      new CompleteRunCommand('run_1', 'runner_1', 130, 'stopped'),
    );

    expect(saved[0]?.outcome?.stopped).toBe(true);
  });

  describe('a run its host stopped for running past its time', () => {
    const RUNNER = RunnerId.of('runner_1');
    const timedOut = new CompleteRunCommand(
      'run_1',
      'runner_1',
      -1,
      'timed-out',
      "Sandbox stopped at the host's time limit. Time limit: 2h0m0s",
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
      }).execute(new CompleteRunCommand('run_1', 'runner_1', 0, 'ended')),
    ).rejects.toMatchObject({ kind: 'conflict' });
  });

  it('refuses a report from a runner that does not lease the run', async () => {
    await expect(
      completing(async () => {}).execute(
        new CompleteRunCommand('run_1', 'runner_2', 0, 'ended', undefined, {
          next: 'deploy',
        }),
      ),
    ).rejects.toMatchObject({ kind: 'conflict' });
  });

  it('refuses an outcome that does not fit its report, and saves nothing', async () => {
    const saved: Run[] = [];

    await expect(
      completing(async (run) => void saved.push(run)).execute(
        new CompleteRunCommand(
          'run_1',
          'runner_1',
          -1,
          'setup-failed',
          'no checkout',
          null,
          'session_1',
        ),
      ),
    ).rejects.toMatchObject({ kind: 'invalid' });
    expect(saved).toEqual([]);
  });
});
