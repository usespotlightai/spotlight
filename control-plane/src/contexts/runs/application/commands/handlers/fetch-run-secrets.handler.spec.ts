import type { RunnerClaimantsPort } from '@runners/application/ports/runner-claimants.port';
import type {
  EgressAuthentication,
  RunnerEgressPort,
  SharedEgressAuthentication,
} from '@runners/application/ports/runner-egress.port';
import {
  FetchRunSecretsCommand,
  FetchSharedRunSecretsCommand,
} from '@runs/application/commands/egress.commands';
import { FetchRunSecretsHandler } from '@runs/application/commands/handlers/fetch-run-secrets.handler';
import { FetchSharedRunSecretsHandler } from '@runs/application/commands/handlers/fetch-shared-run-secrets.handler';
import { EgressSecretFetches } from '@runs/application/services/egress-secret-fetches.service';
import { Run } from '@runs/domain/aggregates/run.aggregate';
import {
  claimer,
  leaseEndOf,
  orderedFor,
} from '@runs/domain/aggregates/run.fake-spec';
import type { RunRepository } from '@runs/domain/repositories/run.repository';
import { ExitCode } from '@runs/domain/value-objects/exit-code.vo';
import { HandoverReport } from '@runs/domain/value-objects/handover-report.vo';
import { RunOutcome } from '@runs/domain/value-objects/run-outcome.vo';
import { RunSpec } from '@runs/domain/value-objects/run-spec.vo';
import type { RunSecretFetch } from '@secrets/application/contracts/run-secret-fetch.contract';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-09-25T12:00:00.000Z');

const RUNNER = 'runner_1';

const FETCHED = {
  secrets: [
    {
      secret: 'LINEAR_API_KEY',
      host: 'mcp.linear.app',
      location: 'header',
      name: 'authorization',
      prefix: 'Bearer ',
      sealed: 'v1.sealed',
    },
  ],
  denied: [{ secret: 'GONE', reason: 'no such secret' }],
};

const leasedRun = (
  workspace = 'ws_1',
  by = RUNNER,
  over: { injectedSecrets?: string[] } = {},
) =>
  Run.enqueue({
    id: RunId.of('run_1'),
    workspaceId: WorkspaceId.of(workspace),
    harness: HarnessId.of('dev'),
    ...orderedFor.spec(),
    spec: RunSpec.of({
      command: { executable: 'sh', args: [] },
      briefing: 'do the thing',
      handover: { options: [], noteLimit: 4_000 },
      resume: {},
      injectedSecrets: over.injectedSecrets ?? ['LINEAR_API_KEY', 'GONE'],
    }),
  }).claim(claimer(RunnerId.of(by), workspace), NOW);

const leaseExpiredRun = () => {
  const leased = leasedRun();

  return leased.expireLease(leaseEndOf(leased));
};

const fetching = (
  egressFor: EgressAuthentication | null,
  run: Run | null = leasedRun(),
  after: Run | null = run,
  shared: SharedEgressAuthentication | null = null,
  mayUseSecrets = true,
  { recording = run, mayStillUseSecrets = mayUseSecrets } = {},
) => {
  const fetchesMade: RunSecretFetch[] = [];
  const lost: string[] = [];
  const handedBack: string[] = [];
  const found = [run, after];
  const allowed = [mayUseSecrets, mayStillUseSecrets];
  let recorded = 0;
  const egress: RunnerEgressPort = {
    authenticate: async (token) =>
      token === 'egress-token' ? egressFor : null,
    sharedWith: async (token) =>
      token === 'shared-token' ? { egressId: 'egress_1' } : null,
    authorizeRunner: async (through, credential) =>
      through.egressId === 'egress_1' && credential === 'proxy-credential'
        ? shared
        : null,
    refused: async () => {},
    runnerForConnectionRecords: async () => null,
  };
  const fetches = new EgressSecretFetches(
    partial<RunRepository>({
      findById: async () =>
        (found.length > 1 ? found.shift() : found[0]) ?? null,
      // The run as it is when the fetch is recorded.
      findLocked: async () => recording,
    }),
    {
      fetchSecrets: async (wanted, whileHeld) => {
        fetchesMade.push(wanted);

        return (await whileHeld(async () => {
          recorded += 1;
        }))
          ? FETCHED
          : null;
      },
    },
    {
      leaseLost: async (lease) => {
        lost.push(`${lease.workspaceId}/${lease.runId}#${lease.attempt}`);
      },
      handedBack: async (lease) => {
        handedBack.push(`${lease.workspaceId}/${lease.runId}#${lease.attempt}`);
      },
      endedFor: async () => {},
    },
    { hosts: () => ['storage.example.com'] },
    partial<RunnerClaimantsPort>({
      mayUseSecrets: async () =>
        (allowed.length > 1 ? allowed.shift() : allowed[0]) ?? false,
    }),
    {
      boundIn: async (_workspace, names) =>
        [
          {
            name: 'LINEAR_API_KEY',
            hosts: ['mcp.linear.app', 'api.linear.app'],
          },
          { name: 'NOT_USED', hosts: ['api.example.com'] },
        ]
          .filter(({ name }) => names.includes(name))
          .map(({ name, hosts }) => ({
            name,
            bindings: hosts.map((host) => ({
              host,
              location: 'header',
              name: 'authorization',
              sent: `Bearer spotlight-egress:${name}`,
            })),
            awaitingValue: false,
            allowsSandbox: false,
          })),
    },
    { inTransaction: (work) => work() },
  );
  const clock = partial<ClockPort>({ now: () => NOW });
  const handler = new FetchRunSecretsHandler(egress, fetches, clock);
  const through = new FetchSharedRunSecretsHandler(egress, fetches, clock);

  return {
    handler,
    through,
    fetches: fetchesMade,
    lost,
    handedBack,
    recorded: () => recorded,
  };
};

const LEASED_RUN: EgressAuthentication = {
  runnerId: RUNNER,
  workspaceId: 'ws_1',
  work: { kind: 'run', id: 'run_1' },
};

describe('FetchRunSecretsHandler', () => {
  it('fetches the secrets of the leased run, for the recipient that egress names', async () => {
    const { handler, fetches } = fetching(LEASED_RUN);

    await expect(
      handler.execute(
        new FetchRunSecretsCommand('egress-token', 'recipient-key'),
      ),
    ).resolves.toEqual({
      outcome: 'fetched',
      runId: 'run_1',
      extraAllowedHosts: ['storage.example.com'],
      bound: ['mcp.linear.app'],
      ...FETCHED,
    });
    expect(fetches).toEqual([
      {
        workspaceId: 'ws_1',
        runId: 'run_1',
        attempt: 1,
        injectedSecrets: ['LINEAR_API_KEY', 'GONE'],
        recipient: 'recipient-key',
        sharedEgress: null,
      },
    ]);
  });

  it('rejects a token that matches no egress', async () => {
    const { handler, fetches } = fetching(LEASED_RUN);

    await expect(
      handler.execute(new FetchRunSecretsCommand('other', 'recipient-key')),
    ).resolves.toEqual({ outcome: 'unauthorized' });
    expect(fetches).toEqual([]);
  });

  it('sends a check only the hosts that every sandbox may connect to', async () => {
    const { handler, fetches } = fetching({
      ...LEASED_RUN,
      work: { kind: 'check', id: 'stack_1' },
    });

    await expect(
      handler.execute(
        new FetchRunSecretsCommand('egress-token', 'recipient-key'),
      ),
    ).resolves.toEqual({
      outcome: 'fetched',
      runId: null,
      extraAllowedHosts: ['storage.example.com'],
      bound: [],
      secrets: [],
      denied: [],
    });
    expect(fetches).toEqual([]);
  });

  it('fetches nothing for a run another runner leases, or one in another workspace', async () => {
    for (const run of [
      leasedRun('ws_1', 'runner_2'),
      leasedRun('ws_2'),
      null,
    ]) {
      const { handler, fetches } = fetching(LEASED_RUN, run);

      await expect(
        handler.execute(
          new FetchRunSecretsCommand('egress-token', 'recipient-key'),
        ),
      ).resolves.toMatchObject({ outcome: 'fetched', secrets: [] });
      expect(fetches).toEqual([]);
    }
  });

  it('fetches for the attempt that leases the run, once it is leased again', async () => {
    const again = leaseExpiredRun().claim(claimer(RunnerId.of(RUNNER)), NOW);
    const { handler, fetches } = fetching(LEASED_RUN, again);

    await expect(
      handler.execute(
        new FetchRunSecretsCommand('egress-token', 'recipient-key'),
      ),
    ).resolves.toMatchObject({ outcome: 'fetched', runId: 'run_1' });
    expect(fetches.map((each) => each.attempt)).toEqual([2]);
  });

  it('ends the lease’s grants when the run ends or is cancelled while it fetches', async () => {
    const ended = leasedRun().complete(
      RunnerId.of(RUNNER),
      RunOutcome.of({ exitCode: ExitCode.of(0), failed: false }),
      HandoverReport.none(),
      NOW,
    );
    const expired = leaseExpiredRun();
    const reclaimed = leaseExpiredRun().claim(
      claimer(RunnerId.of(RUNNER)),
      NOW,
    );

    for (const after of [ended, expired, reclaimed]) {
      for (const recording of [leasedRun(), after]) {
        const { handler, fetches, lost, recorded } = fetching(
          LEASED_RUN,
          leasedRun(),
          after,
          null,
          true,
          { recording },
        );

        await expect(
          handler.execute(
            new FetchRunSecretsCommand('egress-token', 'recipient-key'),
          ),
        ).resolves.toMatchObject({
          outcome: 'fetched',
          runId: null,
          secrets: [],
        });
        expect(fetches).toHaveLength(1);
        expect(recorded()).toBe(recording === after ? 0 : 1);
        expect(lost).toEqual(['ws_1/run_1#1']);
      }
    }
  });
});

describe('FetchRunSecretsHandler, for a runner that gives the run back while it fetches', () => {
  it('hands out nothing, and leaves what the next runner fetched as it is', async () => {
    const waiting = leasedRun().unclaimedBy(RunnerId.of(RUNNER), NOW);
    const taken = waiting.claim(claimer(RunnerId.of('runner_2')), NOW);

    for (const after of [waiting, taken]) {
      for (const recording of [leasedRun(), after]) {
        const { handler, lost, handedBack, recorded } = fetching(
          LEASED_RUN,
          leasedRun(),
          after,
          null,
          true,
          { recording },
        );

        await expect(
          handler.execute(
            new FetchRunSecretsCommand('egress-token', 'recipient-key'),
          ),
        ).resolves.toMatchObject({ runId: null, secrets: [] });
        expect(recorded()).toBe(recording === after ? 0 : 1);
        expect(handedBack).toEqual([]);
        expect(lost).toEqual([]);
      }
    }
  });
});

describe('FetchRunSecretsHandler, while the operator takes the permission away', () => {
  it('hands out no value that it read before, and says why', async () => {
    const { handler, fetches } = fetching(
      LEASED_RUN,
      leasedRun(),
      leasedRun(),
      null,
      true,
      { mayStillUseSecrets: false },
    );
    const reason =
      'The operator of this deployment does not let the platform pool use secrets now.';

    await expect(
      handler.execute(
        new FetchRunSecretsCommand('egress-token', 'recipient-key'),
      ),
    ).resolves.toMatchObject({
      runId: 'run_1',
      bound: ['api.linear.app', 'mcp.linear.app'],
      secrets: [],
      denied: [
        { secret: 'LINEAR_API_KEY', reason },
        { secret: 'GONE', reason },
      ],
    });
    expect(fetches).toHaveLength(1);
  });
});

describe('FetchSharedRunSecretsHandler', () => {
  const SHARED: SharedEgressAuthentication = {
    ...LEASED_RUN,
    egressId: 'egress_1',
  };

  it('fetches for the run of the proxy credential, pinned to the shared egress', async () => {
    const { through, fetches } = fetching(
      null,
      leasedRun(),
      leasedRun(),
      SHARED,
    );

    await expect(
      through.execute(
        new FetchSharedRunSecretsCommand(
          'shared-token',
          'proxy-credential',
          'node-key',
        ),
      ),
    ).resolves.toMatchObject({
      outcome: 'fetched',
      runId: 'run_1',
      bound: ['mcp.linear.app'],
    });
    expect(fetches).toMatchObject([
      { recipient: 'node-key', sharedEgress: 'egress_1' },
    ]);
  });

  it('hands out no secret once the operator does not allow them for the runner any more, and says why, while the run keeps its hosts', async () => {
    const { through, fetches } = fetching(
      null,
      leasedRun(),
      leasedRun(),
      SHARED,
      false,
    );
    const reason =
      'The operator of this deployment does not let the platform pool use secrets now.';

    await expect(
      through.execute(
        new FetchSharedRunSecretsCommand(
          'shared-token',
          'proxy-credential',
          'node-key',
        ),
      ),
    ).resolves.toEqual({
      outcome: 'fetched',
      runId: 'run_1',
      extraAllowedHosts: ['storage.example.com'],
      bound: ['api.linear.app', 'mcp.linear.app'],
      secrets: [],
      denied: [
        { secret: 'LINEAR_API_KEY', reason },
        { secret: 'GONE', reason },
      ],
    });
    expect(fetches).toEqual([]);
  });

  it('rejects an unknown egress token, or a proxy credential that matches no runner', async () => {
    for (const [token, credential] of [
      ['other', 'proxy-credential'],
      ['shared-token', 'another-credential'],
    ]) {
      const { through, fetches } = fetching(
        null,
        leasedRun(),
        leasedRun(),
        SHARED,
      );

      await expect(
        through.execute(
          new FetchSharedRunSecretsCommand(token, credential, 'node-key'),
        ),
      ).resolves.toEqual({ outcome: 'unauthorized' });
      expect(fetches).toEqual([]);
    }
  });

  it('tells egress to wait while the runner has no run, or has lost it', async () => {
    for (const [egressFor, run] of [
      [{ ...SHARED, work: null }, leasedRun()],
      [SHARED, leasedRun('ws_1', 'runner_2')],
    ] as const) {
      const { through, fetches } = fetching(null, run, run, egressFor);

      await expect(
        through.execute(
          new FetchSharedRunSecretsCommand(
            'shared-token',
            'proxy-credential',
            'node-key',
          ),
        ),
      ).resolves.toEqual({ outcome: 'waiting' });
      expect(fetches).toEqual([]);
    }
  });

  it('answers a leased run that injects no secrets, so egress stops requesting', async () => {
    const plain = leasedRun('ws_1', RUNNER, { injectedSecrets: [] });

    for (const mayUseSecrets of [true, false]) {
      const { through } = fetching(null, plain, plain, SHARED, mayUseSecrets);

      await expect(
        through.execute(
          new FetchSharedRunSecretsCommand(
            'shared-token',
            'proxy-credential',
            'node-key',
          ),
        ),
      ).resolves.toMatchObject({
        outcome: 'fetched',
        runId: 'run_1',
        bound: [],
        denied: [],
      });
    }
  });

  it('never takes the egress token of an egress sidecar', async () => {
    const { through } = fetching(LEASED_RUN, leasedRun(), leasedRun(), SHARED);

    await expect(
      through.execute(
        new FetchSharedRunSecretsCommand(
          'egress-token',
          'proxy-credential',
          'node-key',
        ),
      ),
    ).resolves.toEqual({ outcome: 'unauthorized' });
  });
});
