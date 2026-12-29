import { AssistPurpose } from '@assist/domain/value-objects/assist-purpose.vo';
import { AssistSessionId } from '@assist/domain/value-objects/assist-session-id.vo';
import { Runs } from '@assist/infrastructure/acl/runs.adapter';
import type { HarnessProfileShape } from '@runs/application/contracts/harness-profile.contract';
import type { RunOrderContract } from '@runs/application/contracts/run-order.contract';
import type { HarnessCommandsPort } from '@runs/application/ports/harness-commands.port';
import type {
  Chosen,
  HarnessLaunchPort,
} from '@runs/application/ports/harness-launch.port';
import type { QueuedWaitFact } from '@runs/application/ports/queued-waits.port';
import type { RunFacts } from '@runs/application/ports/run-facts.port';
import type { RunLeasesPort } from '@runs/application/ports/run-leases.port';
import type {
  QueuedRunCancellation,
  RunsPort as RunQueuePort,
} from '@runs/application/ports/runs.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { ProfileKey } from '@shared-kernel/domain/value-objects/profile-key.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type {
  RunHarnessChoice,
  StationRunsPort,
} from '@work/application/ports/station-runs.port';
import { describe, expect, it } from 'vitest';

const BASED_ON = partial<RunFacts>({
  runId: RunId.of('run_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  harness: HarnessId.of('claude-code'),
  team: TeamId.of('team_1'),
  placement: RunnerPlacement.of(['vpc-internal']),
  image: null,
  startedFrom: {
    attempt: 1,
    archiveId: 'archive_started',
    archiveRestoredFrom: WorkingCopyRequirement.spotlight(),
    at: new Date(0),
    checkouts: [],
  },
});

const ORDER = {
  run: RunId.of('run_2'),
  session: AssistSessionId.of('assist_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  purpose: AssistPurpose.of('replays.change-judge'),
  basedOn: RunId.of('run_1'),
  briefing: 'Read .spotlight/assist/diff.patch.',
  files: { 'diff.patch': '+ fixed' },
  runsOn: null,
};

const CAREFUL = {
  key: 'careful',
  rules: [],
  mcpServers: [],
  native: {},
  secrets: ['JUDGE_KEY'],
  sandboxEnv: [],
};

const JUDGE_ON_CODEX = {
  harness: 'codex',
  profile: CAREFUL,
  model: 'gpt-5',
  effort: 'xhigh',
};

const adapting = ({
  facts = [BASED_ON],
  waits = [],
  restorable = 'archive_ended',
  choice = { harness: 'claude-code', model: 'opus', effort: 'high' },
  harnesses = ['claude-code'],
  cancelling = 'cancelled',
}: {
  facts?: readonly RunFacts[];
  waits?: readonly QueuedWaitFact[];
  restorable?: string | null;
  choice?: RunHarnessChoice | null;
  harnesses?: readonly string[];
  cancelling?: QueuedRunCancellation['outcome'];
} = {}) => {
  const enqueued: RunOrderContract[] = [];
  const chosen: unknown[] = [];
  const restoredFrom: RunId[] = [];
  const cancelled: string[] = [];
  const runs = partial<RunQueuePort>({
    enqueue: async (order: RunOrderContract) => {
      enqueued.push(order);
      return { outcome: 'enqueued' as const };
    },
    cancelIfQueued: async (run: RunId) => {
      cancelled.push(run.value);
      return cancelling === 'cancelled'
        ? { outcome: cancelling, started: false }
        : { outcome: cancelling };
    },
  });
  const commands: HarnessCommandsPort = {
    problemOf: () => null,
    commandFor: (picked, trail) => {
      chosen.push({ ...picked, trail });
      return harnesses.includes(picked.harness)
        ? { executable: 'claude', args: [], env: {} }
        : null;
    },
  };
  const adapter = new Runs(
    runs,
    { of: async () => facts },
    { waitsOf: async () => waits },
    {
      restorableFor: async (run: RunId) => {
        restoredFrom.push(run);
        return restorable;
      },
    },
    partial<RunLeasesPort>({ leasedBy: async () => null }),
    partial<StationRunsPort>({
      harnessChoiceOf: async () => choice,
    }),
    commands,
    partial<HarnessLaunchPort>({
      readyProfile: (shape: HarnessProfileShape) => ({
        ...shape,
        key: ProfileKey.of(shape.key),
        injectedSecrets: [...shape.secrets],
      }),
      preparedFor: (id: HarnessId, picked: Chosen) => {
        chosen.push({
          harness: id.value,
          model: picked.model?.value,
          effort: picked.effort?.value,
        });
        return harnesses.includes(id.value)
          ? {
              command: { executable: id.value, args: [], env: {} },
              setup: { files: [], mcpServers: [], askKinds: ['execute'] },
            }
          : null;
      },
    }),
  );

  return { adapter, enqueued, chosen, restoredFrom, cancelled };
};

describe('queuing the run of an assist session', () => {
  it('asks runs why the queued runs wait', async () => {
    const waiting = {
      itsTurn: false,
      reason: 'no-pool-matches',
      since: new Date(0),
      quiet: null,
      image: null,
      until: null,
      harness: null,
    } as const;
    const { adapter } = adapting({ waits: [waiting] });

    expect(
      await adapter.waitsOf([RunId.of('run_1'), RunId.of('run_2')]),
    ).toEqual([waiting]);
  });

  it('takes the harness, model, effort, placement and restorable archive of the run it is based on', async () => {
    const { adapter, enqueued, chosen, restoredFrom } = adapting();

    await expect(adapter.enqueue(ORDER)).resolves.toEqual({
      outcome: 'enqueued',
      on: { harness: 'claude-code', model: 'opus' },
    });
    expect(restoredFrom).toEqual([RunId.of('run_1')]);
    expect(chosen).toEqual([
      {
        harness: 'claude-code',
        model: 'opus',
        effort: 'high',
        trail: 'session:assist_1',
      },
    ]);
    expect(enqueued[0]).toMatchObject({
      runId: 'run_2',
      workspaceId: 'ws_1',
      harness: 'claude-code',
      priority: 0,
      placement: { labelGroups: [['vpc-internal']], image: null },
      spec: {
        briefing: ORDER.briefing,
        handover: { options: [], noteLimit: 0 },
      },
      requester: {
        owner: 'assist',
        kind: 'session',
        id: 'assist_1',
        team: 'team_1',
      },
      policy: { holdsTurn: false, asks: 'recorded', listed: false },
      workingCopy: { key: 'assist/assist_1', rejoinable: false },
      restore: { archive: 'archive_ended' },
      extensions: {
        assist: { purpose: 'replays.change-judge', files: ORDER.files },
      },
    });
  });

  it('places the run where the base run could run, not on the digest that run happened to start in', async () => {
    const ranIn = 'ghcr.io/acme/runner@sha256:' + 'a'.repeat(64);
    const onDefault = adapting({
      facts: [{ ...BASED_ON, image: ranIn }],
    });
    const onTag = adapting({
      facts: [
        {
          ...BASED_ON,
          image: ranIn,
          placement: RunnerPlacement.of(['vpc-internal']).in(
            RunnerImage.of('ghcr.io/acme/runner:node'),
          ),
        },
      ],
    });

    await onDefault.adapter.enqueue(ORDER);
    await onTag.adapter.enqueue(ORDER);

    expect(onDefault.enqueued[0]?.placement).toEqual({
      labelGroups: [['vpc-internal']],
      image: null,
      storeFollows: null,
      workingCopies: { kind: 'any' },
    });
    expect(onTag.enqueued[0]?.placement).toEqual({
      labelGroups: [['vpc-internal']],
      image: 'ghcr.io/acme/runner:node',
      storeFollows: null,
      workingCopies: { kind: 'any' },
    });
  });

  it('restores nothing when the run it is based on left no archive to restore', async () => {
    const { adapter, enqueued } = adapting({ restorable: null });

    await adapter.enqueue(ORDER);

    expect(enqueued[0]?.restore).toBeNull();
  });

  it('starts the run’s harness without a model when no station configured it', async () => {
    const { adapter, chosen } = adapting({ choice: null });

    await expect(adapter.enqueue(ORDER)).resolves.toEqual({
      outcome: 'enqueued',
      on: { harness: 'claude-code', model: null },
    });
    expect(chosen).toMatchObject([
      { harness: 'claude-code', model: null, effort: null },
    ]);
  });

  it('runs on the harness, profile, model and effort the order names, whatever the base run ran on', async () => {
    const { adapter, enqueued, chosen } = adapting({
      harnesses: ['claude-code', 'codex'],
    });

    await expect(
      adapter.enqueue({ ...ORDER, runsOn: JUDGE_ON_CODEX }),
    ).resolves.toEqual({
      outcome: 'enqueued',
      on: { harness: 'codex', model: 'gpt-5' },
    });
    expect(chosen).toEqual([
      { harness: 'codex', model: 'gpt-5', effort: 'xhigh' },
    ]);
    expect(enqueued[0]).toMatchObject({
      harness: 'codex',
      restore: { archive: 'archive_ended' },
      spec: {
        harnessSetup: { askKinds: ['execute'] },
        injectedSecrets: ['JUDGE_KEY'],
      },
    });
    expect(enqueued[0]?.spec.command.env).toHaveProperty('TRACEPARENT');
  });

  it('orders the real values that the profile of the judge puts in the sandbox', async () => {
    const { adapter, enqueued } = adapting({
      harnesses: ['claude-code', 'codex'],
    });
    const sandboxEnv = [{ variable: 'APP_KEY', secret: 'DEV_APP_KEY' }];

    await adapter.enqueue({
      ...ORDER,
      runsOn: { ...JUDGE_ON_CODEX, profile: { ...CAREFUL, sandboxEnv } },
    });

    expect(enqueued[0]?.spec.sandboxEnv).toEqual(sandboxEnv);
  });

  it('places a codex run judged by claude-code on any claude-code runner, not where the codex run ran', async () => {
    const { adapter, enqueued } = adapting({
      harnesses: ['claude-code', 'codex'],
      facts: [
        {
          ...BASED_ON,
          harness: HarnessId.of('codex'),
          placement: RunnerPlacement.of(['codex-only']).in(
            RunnerImage.of('ghcr.io/acme/codex:1'),
          ),
        },
      ],
    });

    await expect(
      adapter.enqueue({
        ...ORDER,
        runsOn: {
          harness: 'claude-code',
          profile: CAREFUL,
          model: 'claude-opus-5-5',
          effort: 'high',
        },
      }),
    ).resolves.toEqual({
      outcome: 'enqueued',
      on: { harness: 'claude-code', model: 'claude-opus-5-5' },
    });
    expect(enqueued[0]).toMatchObject({
      harness: 'claude-code',
      restore: { archive: 'archive_ended' },
      placement: {
        labelGroups: [],
        image: null,
        storeFollows: null,
        workingCopies: { kind: 'any' },
      },
    });
  });

  it('queues nothing when no runner can start the harness', async () => {
    const { adapter, enqueued } = adapting({ harnesses: ['codex'] });

    await expect(adapter.enqueue(ORDER)).resolves.toEqual({
      outcome: 'no-harness',
    });
    expect(enqueued).toEqual([]);
  });

  it('queues nothing for a base run of another workspace, or one it cannot find', async () => {
    const elsewhere = adapting({
      facts: [{ ...BASED_ON, workspaceId: WorkspaceId.of('ws_2') }],
    });
    const missing = adapting({ facts: [] });

    await expect(elsewhere.adapter.enqueue(ORDER)).resolves.toEqual({
      outcome: 'base-run-elsewhere',
    });
    await expect(missing.adapter.enqueue(ORDER)).resolves.toEqual({
      outcome: 'base-run-elsewhere',
    });
    expect([...elsewhere.enqueued, ...missing.enqueued]).toEqual([]);
  });
});

describe('cancelling a run no runner ever took', () => {
  const RUN = RunId.of('run_2');
  const queued = partial<RunFacts>({
    ...BASED_ON,
    started: false,
    ended: false,
  });

  it('cancels it while it is queued, and lets it go on once a runner has it', async () => {
    const waiting = adapting({ facts: [queued] });
    const claimed = adapting({ facts: [queued], cancelling: 'claimed' });

    await expect(
      waiting.adapter.cancelUnstarted(RUN, 'Not needed.'),
    ).resolves.toBe(true);
    await expect(
      claimed.adapter.cancelUnstarted(RUN, 'Not needed.'),
    ).resolves.toBe(false);
    expect(waiting.cancelled).toEqual(['run_2']);
  });

  it('leaves one a runner took before, though it is queued again or ended', async () => {
    for (const ended of [false, true]) {
      const { adapter, cancelled } = adapting({
        facts: [{ ...queued, started: true, ended }],
      });

      await expect(adapter.cancelUnstarted(RUN, 'Not needed.')).resolves.toBe(
        false,
      );
      expect(cancelled).toEqual([]);
    }
  });

  it('has nothing to cancel for one that ended before it started, and says to come back for one not queued yet', async () => {
    const ended = adapting({ facts: [{ ...queued, ended: true }] });
    const unknown = adapting({ facts: [] });

    await expect(
      ended.adapter.cancelUnstarted(RUN, 'Not needed.'),
    ).resolves.toBe(true);
    await expect(
      unknown.adapter.cancelUnstarted(RUN, 'Not needed.'),
    ).resolves.toBe(false);
    expect([...ended.cancelled, ...unknown.cancelled]).toEqual([]);
  });
});
