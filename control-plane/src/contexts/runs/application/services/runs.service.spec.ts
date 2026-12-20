import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import type { LineView } from '@lines/application/contracts/line-view.contract';
import type { LinesPort } from '@lines/application/ports/lines.port';
import type { WorkingCopyStoresPort } from '@runners/application/ports/working-copy-stores.port';
import type { RunOrderContract } from '@runs/application/contracts/run-order.contract';
import { REMOTE_VIA_GIT_PROXY } from '@runs/application/contracts/run-spec.contract';
import type {
  HarnessCatalogueEntry,
  HarnessLaunchPort,
} from '@runs/application/ports/harness-launch.port';
import { HeldHarnessKeys } from '@runs/application/services/held-harness-keys.service';
import type { QueuedRunStores } from '@runs/application/services/queued-run-stores.service';
import { Runs } from '@runs/application/services/runs.service';
import type { Run } from '@runs/domain/aggregates/run.aggregate';
import { claimer } from '@runs/domain/aggregates/run.fake-spec';
import { RunAlreadyExistsError } from '@runs/domain/exceptions/run-already-exists.error';
import { RunOrderConflictError } from '@runs/domain/exceptions/run-order-conflict.error';
import { RunVersionConflictError } from '@runs/domain/exceptions/run-version-conflict.error';
import type { RunRepository } from '@runs/domain/repositories/run.repository';
import { ExitCode } from '@runs/domain/value-objects/exit-code.vo';
import { HandoverReport } from '@runs/domain/value-objects/handover-report.vo';
import { Handover } from '@runs/domain/value-objects/handover.vo';
import { HarnessSession } from '@runs/domain/value-objects/harness-session.vo';
import { RunAttempt } from '@runs/domain/value-objects/run-attempt.vo';
import { RunOutcome } from '@runs/domain/value-objects/run-outcome.vo';
import { WarmFingerprint } from '@runs/domain/value-objects/warm-fingerprint.vo';
import { LinesWarmLines } from '@runs/infrastructure/acl/lines-warm-lines.adapter';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-11-07T09:00:00.000Z');

const ORDER: RunOrderContract = {
  runId: 'run_1',
  workspaceId: 'ws_1',
  harness: 'claude-code',
  priority: 0,
  placement: {
    labelGroups: [],
    image: null,
    workingCopies: { kind: 'spotlight' },
    storeFollows: null,
  },
  spec: {
    command: { executable: 'claude-agent-acp', args: [] },
    briefing: 'Fix the queue.',
    handover: { options: ['Review'], noteLimit: 4_000 },
    resume: {},
  },
  requester: {
    owner: 'work',
    kind: 'task',
    id: 'task_1',
    token: '2',
    team: 'team_1',
  },
  policy: {
    holdsTurn: true,
    gated: true,
    actsBeyondItself: true,
    asks: 'requester',
    listed: true,
    exclusive: true,
    waitsOutHolds: false,
  },
  workingCopy: {
    key: 'work/task-task_1',
    rejoinable: true,
    restores: 'always',
  },
  restore: null,
  extensions: {},
  tags: { taskId: 'task_1' },
  line: null,
  refusal: null,
};

const ISOLATED: RunOrderContract = {
  ...ORDER,
  requester: {
    owner: 'replays',
    kind: 'replay',
    id: 'run_1',
    token: null,
    team: 'team_1',
  },
  policy: {
    holdsTurn: false,
    gated: false,
    actsBeyondItself: false,
    asks: 'recorded',
    listed: false,
    exclusive: false,
    waitsOutHolds: false,
  },
  workingCopy: {
    key: 'replays/replay-run_1',
    rejoinable: false,
    restores: 'when-continuing',
  },
  restore: { archive: 'archive_1' },
  extensions: { replay: { archive: 'archive_1', movesOnAfter: ['spec'] } },
  tags: {},
  line: null,
};

const lineViewOf = (over: Partial<LineView>): LineView =>
  partial<LineView>({
    id: 'line_1',
    workspaceId: 'ws_1',
    runners: [],
    image: null,
    warmSandboxes: 1,
    repositories: [],
    workingCopies: null,
    ...over,
  });

const harnessKeys = (held: readonly string[] = []) =>
  new HeldHarnessKeys(
    partial<HarnessLaunchPort>({
      catalogue: () => [
        partial<HarnessCatalogueEntry>({
          id: 'claude-code',
          harnessKeys: ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN'],
        }),
      ],
    }),
    {
      namesIn: async () => held,
      sandboxSecrets: async () => [],
    },
  );

const storedRun = (stored: ReadonlyMap<string, Run>, id: string): Run => {
  const run = stored.get(id);

  if (run === undefined) {
    throw new Error(`expected run ${id} to be stored`);
  }

  return run;
};

const inMemory = (held: readonly string[] = []) => {
  const stored = new Map<string, Run>();
  const enqueued = vi.fn(async (_: Run) => {});
  const runs = partial<RunRepository>({
    findById: async (id: RunId) => stored.get(id.value) ?? null,
    add: async (run: Run) => {
      if (stored.has(run.id.value)) {
        throw new RunAlreadyExistsError(run.id.value);
      }
      stored.set(run.id.value, run);
    },
    save: async (run: Run) => {
      stored.set(run.id.value, run);
    },
  });

  return {
    stored,
    enqueued,
    runs: new Runs(
      runs,
      { sha256: (text) => `sha:${text.length}:${text}` },
      { now: () => NOW, sleep: async () => {} },
      harnessKeys(held),
      partial<QueuedRunStores>({ enqueued }),
    ),
  };
};

describe('Runs, the facade other parts of Work order and stop runs through', () => {
  it('checks the store of a run it queued once more, also when the same order comes again after a failure, so a store change that came between is not missed', async () => {
    const { runs, enqueued } = inMemory();

    await runs.enqueue(ORDER);
    await runs.enqueue(ORDER);

    expect(enqueued.mock.calls.map(([run]) => run.id.value)).toEqual([
      'run_1',
      'run_1',
    ]);
  });

  it('keeps the store its order names in the run’s placement', async () => {
    const { runs, stored } = inMemory();

    await runs.enqueue({
      ...ORDER,
      placement: {
        ...ORDER.placement,
        workingCopies: { kind: 'store', store: 'pando-eu' },
      },
    });

    expect(
      storedRun(stored, 'run_1').placement.workingCopies.toParts(),
    ).toEqual({ kind: 'store', store: 'pando-eu' });
  });

  it('enqueues the run an order describes, for the team it names', async () => {
    const { runs, stored } = inMemory();

    await runs.enqueue(ORDER);

    const run = stored.get('run_1');
    expect(run?.state).toBe('queued');
    expect(run?.team?.value).toBe('team_1');
    expect(run?.requester.subject).toBe('work/task/task_1');
    expect(run?.requester.token).toBe('2');
    expect(run?.orderFingerprint).toMatch(/^sha:/);
  });

  it('keeps the setup of the line the run is ordered on as its own checkouts and placement give it, matching the line’s warm sandboxes', async () => {
    const { runs, stored } = inMemory();
    const placement = {
      labelGroups: [['gpu']],
      image: null,
      workingCopies: { kind: 'spotlight' as const },
      storeFollows: null,
    };
    const spec = {
      ...ORDER.spec,
      checkouts: [
        {
          remote: REMOTE_VIA_GIT_PROXY,
          repository: 'acme/widgets',
          path: 'widgets',
          setup: 'npm ci',
        },
        { remote: REMOTE_VIA_GIT_PROXY, repository: 'acme/api', path: 'api' },
      ],
    };
    const [warm] = await new LinesWarmLines(
      partial<LinesPort>({
        keepingWarmSandboxes: async () => [
          lineViewOf({
            runners: ['gpu'],
            repositories: [
              { repository: 'acme/api', setup: null },
              { repository: 'acme/widgets', setup: 'npm ci' },
            ],
          }),
        ],
      }),
      partial<WorkingCopyStoresPort>({
        ofWorkspace: async () => WorkingCopyRequirement.spotlight(),
      }),
      partial<TeamDirectoryPort>({}),
    ).keepingWarmSandboxes();

    await runs.enqueue({ ...ORDER, placement, spec, line: 'line_1' });
    await runs.enqueue({
      ...ORDER,
      runId: 'run_2',
      placement,
      spec: {
        ...spec,
        checkouts: [
          {
            remote: REMOTE_VIA_GIT_PROXY,
            repository: 'acme/widgets',
            path: 'widgets',
          },
        ],
      },
      line: 'line_1',
    });
    await runs.enqueue({ ...ORDER, runId: 'run_3', placement, spec });
    await runs.enqueue({
      ...ORDER,
      runId: 'run_4',
      placement,
      spec: {
        ...spec,
        checkouts: [
          {
            remote: REMOTE_VIA_GIT_PROXY,
            repository: 'fork/widgets',
            path: 'widgets',
            setup: 'npm ci',
          },
          { remote: REMOTE_VIA_GIT_PROXY, repository: 'acme/api', path: 'api' },
        ],
      },
      line: 'line_1',
    });

    expect(
      stored
        .get('run_1')
        ?.lineFingerprint?.equals(WarmFingerprint.ofSetup(warm)),
    ).toBe(true);
    expect(
      stored
        .get('run_2')
        ?.lineFingerprint?.equals(WarmFingerprint.ofSetup(warm)),
    ).toBe(false);
    expect(stored.get('run_3')?.lineFingerprint).toBeNull();
    expect(
      stored
        .get('run_4')
        ?.lineFingerprint?.equals(WarmFingerprint.ofSetup(warm)),
    ).toBe(false);
  });

  it('keeps what the order asks of the run: its working copy, the exact archive, extensions and tags', async () => {
    const { runs, stored } = inMemory();

    await runs.enqueue(ISOLATED);

    const run = stored.get('run_1');
    expect(run?.workingCopyKey?.value).toBe('replays/replay-run_1');
    expect(run?.restore?.value).toBe('archive_1');
    expect(run?.extensions.value).toEqual({
      replay: { archive: 'archive_1', movesOnAfter: ['spec'] },
    });
    expect(run?.tags.value).toEqual({});
    expect(run?.policy.actsBeyondItself).toBe(false);
  });

  it('refuses an order whose working copy belongs to another requester, or whose extension takes the name of a run field', async () => {
    const { runs, stored } = inMemory();

    await expect(
      runs.enqueue({
        ...ISOLATED,
        workingCopy: {
          key: 'work/task-task_1',
          rejoinable: true,
          restores: 'always',
        },
      }),
    ).resolves.toMatchObject({ outcome: 'refused' });
    await expect(
      runs.enqueue({
        ...ISOLATED,
        runId: 'run_2',
        extensions: { checkouts: [] },
      }),
    ).resolves.toMatchObject({ outcome: 'refused' });
    expect(stored.size).toBe(0);
  });

  it('refuses an order that keeps the run to itself yet has it act beyond itself', async () => {
    const { runs } = inMemory();

    await expect(
      runs.enqueue({
        ...ISOLATED,
        spec: { ...ISOLATED.spec, injectedSecrets: ['LINEAR_API_KEY'] },
      }),
    ).resolves.toMatchObject({ outcome: 'refused' });
  });

  it('has egress inject each harness key the workspace holds, and gives the harness its stand-in', async () => {
    const { runs, stored } = inMemory(['ANTHROPIC_API_KEY', 'LINEAR_API_KEY']);

    await runs.enqueue(ORDER);

    const run = stored.get('run_1');
    expect(run?.spec.value.command.env).toEqual({
      ANTHROPIC_API_KEY: 'spotlight-egress:ANTHROPIC_API_KEY',
    });
    expect(run?.spec.injectedSecrets.map((each) => each.value)).toEqual([
      'ANTHROPIC_API_KEY',
    ]);
    expect(run?.injectsSecrets).toBe(true);
  });

  it('changes nothing when the workspace holds none of the harness’s keys', async () => {
    const { runs, stored } = inMemory(['LINEAR_API_KEY']);

    await runs.enqueue(ORDER);

    expect(stored.get('run_1')?.spec.value).toEqual(ORDER.spec);
  });

  it('gives a run that keeps to itself its harness keys', async () => {
    const { runs, stored } = inMemory(['CLAUDE_CODE_OAUTH_TOKEN']);

    await expect(runs.enqueue(ISOLATED)).resolves.toEqual({
      outcome: 'enqueued',
    });
    expect(
      stored.get('run_1')?.spec.injectedSecrets.map((each) => each.value),
    ).toEqual(['CLAUDE_CODE_OAUTH_TOKEN']);
  });

  it('does nothing when the same order comes again', async () => {
    const { runs, stored } = inMemory();

    await runs.enqueue(ORDER);
    const first = stored.get('run_1');
    await runs.enqueue({
      ...ORDER,
      placement: {
        image: null,
        labelGroups: [],
        workingCopies: { kind: 'spotlight' },
        storeFollows: null,
      },
    });

    expect(stored.get('run_1')).toBe(first);
  });

  it('refuses another order under a run id that is already ordered', async () => {
    const { runs } = inMemory();

    await runs.enqueue(ORDER);

    await expect(runs.enqueue({ ...ORDER, priority: 5 })).rejects.toThrow(
      RunOrderConflictError,
    );
  });

  it('creates a refused order as a run that ended at once', async () => {
    const { runs, stored } = inMemory();

    await runs.enqueue({
      ...ORDER,
      refusal: [{ description: 'The catalog denies the tool.' }],
    });

    expect(stored.get('run_1')?.state).toBe('failed');
  });

  it('resumes a kept run with the tools it gained, and says it resumed only once', async () => {
    const { runs, stored } = inMemory();
    await runs.enqueue(ORDER);
    const runId = RunId.of('run_1');
    const runner = RunnerId.of('runner_1');
    const queued = stored.get('run_1');
    if (!queued) {
      throw new Error('The order made no run');
    }
    stored.set(
      'run_1',
      queued
        .claim(claimer(runner), NOW)
        .reportTurn(
          runner,
          RunOutcome.of({ exitCode: ExitCode.of(0), failed: false }),
          HandoverReport.of({
            handover: Handover.of({ next: 'review', note: 'Which queue?' }),
            session: HarnessSession.of('session_1'),
          }),
          NOW,
        )
        .keep(RunAttempt.of(runId, 1), NOW),
    );
    const change = {
      removed: [],
      added: [
        {
          name: 'sentry.get-issue',
          description: 'Read the Sentry issue.',
          inputs: [],
          approval: null,
        },
      ],
    };

    expect(await runs.resume(runId, 1, 'answered', [], change, false)).toBe(
      'resumed',
    );
    expect(stored.get('run_1')?.spec.value.changedTools).toEqual({
      added: ['sentry.get-issue'],
      removed: [],
    });
    expect(await runs.resume(runId, 1, 'answered', [], change, false)).toBe(
      'not-resumed',
    );
  });

  it.each([
    [false, true],
    [true, false],
  ])(
    'resumes a run that owes its pull request owing it still only while the task has opened none (opened: %s)',
    async (opened, owes) => {
      const { runs, stored } = inMemory();
      await runs.enqueue({
        ...ORDER,
        spec: {
          ...ORDER.spec,
          handover: { ...ORDER.spec.handover, owesPullRequest: true },
        },
      });
      const runId = RunId.of('run_1');
      const runner = RunnerId.of('runner_1');
      const queued = stored.get('run_1');
      if (!queued) {
        throw new Error('The order made no run');
      }
      stored.set(
        'run_1',
        queued
          .claim(claimer(runner), NOW)
          .reportTurn(
            runner,
            RunOutcome.of({ exitCode: ExitCode.of(0), failed: false }),
            HandoverReport.of({
              handover: Handover.of({
                next: 'review',
                note: 'Open it?',
                suggest: 'done',
              }),
              session: HarnessSession.of('session_1'),
            }),
            NOW,
          )
          .keep(RunAttempt.of(runId, 1), NOW),
      );

      await runs.resume(
        runId,
        1,
        'answered',
        [],
        { removed: [], added: [] },
        opened,
      );

      expect(stored.get('run_1')?.spec.owesPullRequest).toBe(owes);
      expect(stored.get('run_1')?.spec.value.resume.asked).toEqual({
        next: 'review',
        suggest: 'done',
        note: 'Open it?',
      });
    },
  );

  it.each([
    [[], ['CLAUDE_CODE_OAUTH_TOKEN'], true],
    [['CLAUDE_CODE_OAUTH_TOKEN'], [], false],
  ])(
    'resumes a run wearing the harness keys its workspace holds now, not those it held when the run was ordered (held %j, then %j)',
    async (before, after, injects) => {
      const held: string[] = [...before];
      const { runs, stored } = inMemory(held);
      await runs.enqueue(ORDER);
      const runId = RunId.of('run_1');
      const runner = RunnerId.of('runner_1');
      stored.set(
        'run_1',
        storedRun(stored, 'run_1')
          .claim(claimer(runner), NOW)
          .reportTurn(
            runner,
            RunOutcome.of({ exitCode: ExitCode.of(0), failed: false }),
            HandoverReport.of({
              handover: Handover.of({ next: 'review', note: 'Which queue?' }),
              session: HarnessSession.of('session_1'),
            }),
            NOW,
          )
          .keep(RunAttempt.of(runId, 1), NOW),
      );
      held.splice(0, held.length, ...after);

      await runs.resume(
        runId,
        1,
        'answered',
        [],
        { removed: [], added: [] },
        false,
      );

      const resumed = storedRun(stored, 'run_1');
      expect(resumed.state).toBe('queued');
      expect(resumed.injectsSecrets).toBe(injects);
      expect(resumed.spec.harnessKeys.map((each) => each.value)).toEqual(after);
      expect(resumed.spec.value.command.env?.['CLAUDE_CODE_OAUTH_TOKEN']).toBe(
        injects ? 'spotlight-egress:CLAUDE_CODE_OAUTH_TOKEN' : undefined,
      );
    },
  );

  it('leaves a run already back on the queue as it is when the same resume comes again, also after the workspace took a key (R11-P2-129)', async () => {
    const held: string[] = [];
    const { runs, stored } = inMemory(held);
    await runs.enqueue(ORDER);
    held.push('CLAUDE_CODE_OAUTH_TOKEN');
    const queued = storedRun(stored, 'run_1');

    expect(
      await runs.resume(
        RunId.of('run_1'),
        1,
        'answered',
        [],
        { removed: [], added: [] },
        false,
      ),
    ).toBe('not-resumed');
    expect(storedRun(stored, 'run_1')).toBe(queued);
    expect(storedRun(stored, 'run_1').injectsSecrets).toBe(false);
  });

  it('cancels a queued run and says what it was', async () => {
    const { runs, stored } = inMemory();
    await runs.enqueue(ORDER);

    expect(await runs.cancel(RunId.of('run_1'), 'Moved on.')).toEqual({
      was: 'queued',
      started: false,
    });
    expect(stored.get('run_1')?.state).toBe('cancelled');
    expect(await runs.cancel(RunId.of('run_9'), 'Moved on.')).toEqual({
      was: 'unknown',
      started: false,
    });
  });

  it('cancels only a run still on the queue when asked to', async () => {
    const { runs, stored } = inMemory();
    await runs.enqueue(ORDER);
    stored.set(
      'run_1',
      storedRun(stored, 'run_1').claim(claimer(RunnerId.of('runner_1')), NOW),
    );

    expect(await runs.cancelIfQueued(RunId.of('run_1'), 'Too late.')).toEqual({
      outcome: 'claimed',
    });
    expect(stored.get('run_1')?.state).toBe('claimed');
  });

  it('records a stop request on a claimed run', async () => {
    const { runs, stored } = inMemory();
    await runs.enqueue(ORDER);
    stored.set(
      'run_1',
      storedRun(stored, 'run_1').claim(claimer(RunnerId.of('runner_1')), NOW),
    );

    await runs.requestStop(RunId.of('run_1'));

    expect(stored.get('run_1')?.stopRequestedAt).toEqual(NOW);
  });

  it('answers from the cancel that saved when a runner claims the run first', async () => {
    const { runs, stored } = inMemory();
    await runs.enqueue(ORDER);
    const queued = storedRun(stored, 'run_1');
    const claimed = queued.claim(claimer(RunnerId.of('runner_1')), NOW);
    let reads = 0;
    const racing = new Runs(
      partial<RunRepository>({
        findById: async () => (reads++ === 0 ? queued : claimed),
        save: async (run: Run) => {
          if (run.state === 'cancelled') {
            throw new RunVersionConflictError(run.id.value);
          }
          stored.set(run.id.value, run);
        },
      }),
      { sha256: (text) => text },
      { now: () => NOW, sleep: async () => {} },
      harnessKeys(),
      partial<QueuedRunStores>({}),
    );

    expect(await racing.cancel(RunId.of('run_1'), 'Moved on.')).toEqual({
      was: 'claimed',
      started: false,
    });
    expect(stored.get('run_1')?.stopRequested).toBe(true);
  });

  it('answers claimed when a runner claims a run cancelled only while queued', async () => {
    const { runs, stored } = inMemory();
    await runs.enqueue(ORDER);
    const queued = storedRun(stored, 'run_1');
    const claimed = queued.claim(claimer(RunnerId.of('runner_1')), NOW);
    let reads = 0;
    const racing = new Runs(
      partial<RunRepository>({
        findById: async () => (reads++ === 0 ? queued : claimed),
        save: async (run: Run) => {
          throw new RunVersionConflictError(run.id.value);
        },
      }),
      { sha256: (text) => text },
      { now: () => NOW, sleep: async () => {} },
      harnessKeys(),
      partial<QueuedRunStores>({}),
    );

    expect(await racing.cancelIfQueued(RunId.of('run_1'), 'Stopped.')).toEqual({
      outcome: 'claimed',
    });
  });
});
