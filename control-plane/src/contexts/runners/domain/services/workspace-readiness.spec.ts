import { EGRESS_ID } from '@runners/domain/aggregates/egress.fake-spec';
import { RunnerHost } from '@runners/domain/aggregates/runner-host.aggregate';
import type { RunnerPool } from '@runners/domain/aggregates/runner-pool.aggregate';
import {
  aHost,
  anOwnPoolWithThePlatformKey,
  aPlatformPool,
  aPullPool,
  aPushPool,
  aSandboxReport,
  aTrust,
  HOST_ID,
  STARTED_AT,
} from '@runners/domain/aggregates/runner-pool.fake-spec';
import type { RunnerTrust } from '@runners/domain/aggregates/runner-trust.aggregate';
import {
  type WorkspaceRunnerFacts,
  WorkspaceReadiness,
} from '@runners/domain/services/workspace-readiness';
import { BootId } from '@runners/domain/value-objects/boot-id.vo';
import { CredentialSource } from '@runners/domain/value-objects/credential-source.vo';
import { EgressReference } from '@runners/domain/value-objects/egress-reference.vo';
import { HostId } from '@runners/domain/value-objects/host-id.vo';
import { HostReport } from '@runners/domain/value-objects/host-report.vo';
import { changeActorIn } from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const DAY = 24 * 60 * 60_000;

const facts = (
  over: Partial<WorkspaceRunnerFacts> = {},
): WorkspaceRunnerFacts => ({
  pools: [],
  hosts: [],
  platform: {
    poolSet: true,
    poolStartsDisabled: false,
    poolStartsAllowingSecrets: true,
    poolEgressSet: true,
    egressSet: true,
  },
  now: STARTED_AT,
  ...over,
});

const aHostWithoutHarness = (): RunnerHost =>
  RunnerHost.fromHeartbeat({
    id: HOST_ID,
    workspaceId: WorkspaceId.of('ws_1'),
    source: CredentialSource.ofId(aPullPool().id),
    bootId: BootId.of('boot_1'),
    report: HostReport.of({
      name: 'build-box',
      release: '0.9.0',
      containerRuntime: 'docker',
      capacity: 4,
      running: [],
      images: [
        { image: 'ghcr.io/acme/bare:1', isDefault: true, harnesses: [] },
      ],
    }),
    sandboxes: aSandboxReport(),
    at: STARTED_AT,
  });

describe('WorkspaceReadiness', () => {
  it('is not ready with no pool and no host, nor with only a pull pool', () => {
    expect(WorkspaceReadiness.readyToRun(facts())).toBe(false);
    expect(WorkspaceReadiness.readyToRun(facts({ pools: [aPullPool()] }))).toBe(
      false,
    );
  });

  it('is not ready with a limited platform pool that stays while no provisioner is set', () => {
    const limited = facts({
      pools: [aPlatformPool({ maxRuns: 5 })],
      platform: {
        poolSet: false,
        poolStartsDisabled: false,
        poolStartsAllowingSecrets: true,
        poolEgressSet: true,
        egressSet: true,
      },
    });

    expect(WorkspaceReadiness.readyToRun(limited)).toBe(false);
    expect(WorkspaceReadiness.hasPlatformRunners(limited)).toBe(false);
  });

  it('is ready with a pool that provisions, as RunnerPool.canProvision decides', () => {
    expect(WorkspaceReadiness.readyToRun(facts({ pools: [aPushPool()] }))).toBe(
      true,
    );
    expect(
      WorkspaceReadiness.readyToRun(facts({ pools: [aPlatformPool()] })),
    ).toBe(true);
    expect(
      WorkspaceReadiness.readyToRun(
        facts({
          pools: [aPlatformPool()],
          platform: {
            poolSet: false,
            poolStartsDisabled: false,
            poolStartsAllowingSecrets: true,
            poolEgressSet: true,
            egressSet: true,
          },
        }),
      ),
    ).toBe(false);
    expect(
      WorkspaceReadiness.readyToRun(
        facts({ pools: [aPlatformPool({ disabled: true })] }),
      ),
    ).toBe(false);
  });

  it('is ready with a host that serves a harness until it is stale', () => {
    expect(WorkspaceReadiness.readyToRun(facts({ hosts: [aHost()] }))).toBe(
      true,
    );
    expect(
      WorkspaceReadiness.readyToRun(
        facts({
          hosts: [aHost()],
          now: new Date(STARTED_AT.getTime() + DAY),
        }),
      ),
    ).toBe(false);
    expect(
      WorkspaceReadiness.readyToRun(facts({ hosts: [aHostWithoutHarness()] })),
    ).toBe(false);
  });

  it('is ready for work that needs egress with a host, or a pool that provisions with egress', () => {
    expect(WorkspaceReadiness.readyForEgress(facts({ hosts: [aHost()] }))).toBe(
      true,
    );
    expect(
      WorkspaceReadiness.readyForEgress(facts({ pools: [aPushPool()] })),
    ).toBe(false);
    expect(
      WorkspaceReadiness.readyForEgress(
        facts({
          pools: [aPushPool({ egress: EgressReference.to(EGRESS_ID) })],
        }),
      ),
    ).toBe(true);
  });

  it('keeps the platform pool from work that needs egress until the operator allows it secrets', () => {
    const egress = EgressReference.platform();
    const withheld = facts({ pools: [aPlatformPool({ egress })] });

    expect(WorkspaceReadiness.readyToRun(withheld)).toBe(true);
    expect(WorkspaceReadiness.readyForEgress(withheld)).toBe(false);
    expect(
      WorkspaceReadiness.readyForEgress(
        facts({
          pools: [aPlatformPool({ egress, allows: { allowsSecrets: true } })],
        }),
      ),
    ).toBe(true);
  });

  it('says that runs that use secrets wait for the operator only while the platform pool is there without permission, and no own pool or trust', () => {
    const waits = (
      pools: RunnerPool[],
      trusts: RunnerTrust[] = [],
      poolSet = true,
    ) =>
      WorkspaceReadiness.secretsWaitForTheOperator({
        pools,
        trusts,
        platform: { poolSet },
      });

    expect(waits([aPlatformPool()])).toBe(true);
    expect(waits([aPlatformPool({ allows: { allowsSecrets: true } })])).toBe(
      false,
    );
    expect(waits([aPlatformPool(), aPushPool()])).toBe(false);
    expect(waits([aPlatformPool(), aPullPool()])).toBe(false);
    expect(waits([aPlatformPool()], [aTrust()])).toBe(false);
    expect(waits([aPlatformPool()], [aTrust().delete(changeActorIn())])).toBe(
      true,
    );
    expect(waits([aPlatformPool({ disabled: true })])).toBe(false);
    expect(waits([aPlatformPool()], [], false)).toBe(false);
    expect(waits([])).toBe(false);
  });

  it('gives platform runners while the deployment sets the provisioner and the operator did not disable the pool, also before the pool is there', () => {
    expect(WorkspaceReadiness.hasPlatformRunners(facts())).toBe(true);
    expect(
      WorkspaceReadiness.hasPlatformRunners(
        facts({ pools: [aPlatformPool()] }),
      ),
    ).toBe(true);
    expect(
      WorkspaceReadiness.hasPlatformRunners(
        facts({ pools: [aPlatformPool({ disabled: true })] }),
      ),
    ).toBe(false);
    expect(
      WorkspaceReadiness.hasPlatformRunners(
        facts({
          platform: {
            poolSet: false,
            poolStartsDisabled: false,
            poolStartsAllowingSecrets: true,
            poolEgressSet: true,
            egressSet: true,
          },
        }),
      ),
    ).toBe(false);
  });

  it('gives no platform runners before the pool is there where it starts disabled, and gives them once the operator enables it', () => {
    const platform = {
      poolSet: true,
      poolStartsDisabled: true,
      poolStartsAllowingSecrets: true,
      poolEgressSet: true,
      egressSet: true,
    };

    expect(WorkspaceReadiness.hasPlatformRunners(facts({ platform }))).toBe(
      false,
    );
    expect(
      WorkspaceReadiness.hasPlatformRunners(
        facts({ platform, pools: [aPlatformPool()] }),
      ),
    ).toBe(true);
  });

  it('counts the slots of the hosts that take work now, and none without such a host', () => {
    const other = aHost({ id: HostId.of('01J8ZQ4Y7N3K5V2W9X6RTBHCDF') });

    expect(WorkspaceReadiness.hostCapacity(facts())).toBeNull();
    expect(
      WorkspaceReadiness.hostCapacity(facts({ hosts: [aHost(), other] })),
    ).toBe(8);
    expect(
      WorkspaceReadiness.hostCapacity(
        facts({ hosts: [aHost(), aHostWithoutHarness()] }),
      ),
    ).toBe(4);
    expect(
      WorkspaceReadiness.hostCapacity(
        facts({ hosts: [aHost()], now: new Date(STARTED_AT.getTime() + DAY) }),
      ),
    ).toBeNull();
  });

  it.each([
    ['the pool may take secrets', {}, {}, true],
    ['the operator allows it no secrets', { allows: {} }, {}, false],
    ['the pool is off', { disabled: true }, {}, false],
    ['the pool has no egress', { egress: null }, {}, false],
    ['no provisioner is set', {}, { poolSet: false }, false],
    ['no platform egress is set', {}, { egressSet: false }, false],
  ])(
    'says whether the platform pool gives runs their secrets when %s',
    (_when, pool, platform, injects) => {
      expect(
        WorkspaceReadiness.platformPoolInjectsSecrets({
          pools: [
            aPlatformPool({
              allows: { allowsSecrets: true },
              egress: EgressReference.platform(),
              ...pool,
            }),
          ],
          platform: { ...facts().platform, ...platform },
        }),
      ).toBe(injects);
    },
  );

  it.each([
    ['takes secrets from the start', {}, true],
    ['starts without secrets', { poolStartsAllowingSecrets: false }, false],
    ['starts disabled', { poolStartsDisabled: true }, false],
    ['names no egress', { poolEgressSet: false }, false],
    ['has no provisioner', { poolSet: false }, false],
    ['has no platform egress', { egressSet: false }, false],
  ])(
    'counts a platform pool that is on its way as it will start, when it %s',
    (_when, platform, injects) => {
      expect(
        WorkspaceReadiness.platformPoolInjectsSecrets(
          facts({ platform: { ...facts().platform, ...platform } }),
        ),
      ).toBe(injects);
    },
  );

  it('waits for no platform pool while a pool of the workspace holds its key', () => {
    const held = facts({ pools: [anOwnPoolWithThePlatformKey()] });

    expect(WorkspaceReadiness.hasPlatformRunners(held)).toBe(false);
    expect(WorkspaceReadiness.platformPoolInjectsSecrets(held)).toBe(false);
  });

  it('does not count a pool or a host of the workspace as the platform pool', () => {
    expect(
      WorkspaceReadiness.platformPoolInjectsSecrets(
        facts({
          pools: [aPullPool(), aPushPool()],
          hosts: [aHost()],
          platform: { ...facts().platform, poolStartsAllowingSecrets: false },
        }),
      ),
    ).toBe(false);
  });
});
