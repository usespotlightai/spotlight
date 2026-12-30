import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type {
  HostResponseDto,
  IdleSandboxResponseDto,
  LiveRunnerResponseDto,
} from '@/lib/api';
import {
  type ActiveRunner,
  baseBuildLabel,
  formatRun,
  type Host,
  heartbeatAt,
  hiddenFromViewer,
  hiddenRunTip,
  type HostChild,
  hostChildren,
  hostInFilter,
  hostSlots,
  hostSlotsTip,
  hostStatus,
  type IdleSandbox,
  idleSandboxLabel,
  imageHarnesses,
  leasedRunPath,
  onlineCount,
  platformPoolTip,
  runnerStatus,
  sandboxActivity,
  sandboxStatus,
  sandboxStatusTip,
  sourceLabel,
  suggestedPoolName,
  warmSandboxLabel,
  withActivity,
} from '@/lib/runner';

const NOW = new Date('2026-08-30T12:00:00.000Z');

const host = (over: Partial<HostResponseDto> = {}): HostResponseDto => ({
  id: 'K7Q2M4ZC3VYH6N5RB8WX1TDJ9P',
  name: 'build-box-1',
  source: { kind: 'pool', key: 'build-farm', platform: null },
  release: 'v1.4.0',
  unavailableReason: null,
  containerRuntime: 'Docker Engine 27.3.1 (linux/amd64)',
  capacity: 4,
  slotsTaken: 0,
  slotsOffered: 4,
  idleSandboxes: [],
  images: [],
  firstHeartbeatAt: '2026-08-30T09:00:00.000Z',
  onlineSince: '2026-08-30T11:00:00.000Z',
  lastHeartbeatAt: '2026-08-30T11:30:00.000Z',
  online: true,
  ...over,
});

const hosted = (
  over: Partial<Omit<Host, 'idleSandboxes'>> = {},
  idleSandboxes: Host['idleSandboxes'] = [],
): Host => ({
  ...host(),
  runners: [],
  ...over,
  idleSandboxes,
});

const idleSandbox = (
  over: Partial<IdleSandboxResponseDto> = {},
): IdleSandboxResponseDto => ({
  id: 'sandbox_1',
  workingCopyKey: 'work/task-task_1',
  warmLineId: null,
  baseName: null,
  image: 'ghcr.io/acme/runner:main',
  status: 'ready',
  idleSince: '2026-08-30T11:53:00.000Z',
  startedAt: '2026-08-30T11:10:00.000Z',
  ...over,
});

const runner = (
  over: Partial<LiveRunnerResponseDto> = {},
): LiveRunnerResponseDto => ({
  id: 'runner_1',
  source: { kind: 'pool', key: 'ephemeral', platform: null },
  hostId: null,
  image: null,
  harnesses: [],
  startedAt: '2026-08-30T11:00:00.000Z',
  lastHeartbeatAt: null,
  ...over,
});

describe('heartbeatAt', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => vi.useRealTimers());

  it('says when an online host came online', () => {
    expect(heartbeatAt(hosted())).toBe('Online since 1h ago');
  });

  it('says when an offline host sent its last heartbeat', () => {
    expect(heartbeatAt(hosted({ online: false }))).toBe(
      'Last heartbeat 30m ago',
    );
  });
});

const LEASED_RUN = {
  id: 'run_7',
  state: 'claimed',
  kind: 'task' as const,
  teamId: 'team_1',
  title: 'Drain the stuck retry queues',
  hiddenReason: null,
  link: { runId: 'run_7', teamId: 'team_1' },
};

const JUDGING = {
  ...LEASED_RUN,
  id: 'run_9',
  kind: 'session',
  title: 'Judging Implementation on “Incident owners 2/5”',
  link: { runId: 'run_7', teamId: 'team_1' },
};

const HIDDEN_RUN = {
  ...LEASED_RUN,
  title: null,
  hiddenReason: 'Title hidden. This run belongs to a team you’re not on.',
  link: null,
};

const busy = (id: string): ActiveRunner => ({
  ...runner({ id, hostId: 'K7Q2M4ZC3VYH6N5RB8WX1TDJ9P' }),
  currentRun: LEASED_RUN,
});

describe('hostStatus', () => {
  it('counts the runs on a host', () => {
    expect(
      hostStatus(hosted({ runners: [busy('runner_1')], slotsTaken: 3 })),
    ).toBe('Running 1');
    expect(hostStatus(hosted({ slotsTaken: 2 }))).toBe('Idle');
    expect(
      hostStatus(
        hosted({ online: false, runners: [busy('runner_1')], slotsTaken: 1 }),
      ),
    ).toBe('Offline');
  });
});

describe('hostSlots', () => {
  it('counts the slots that runners and idle sandboxes take, while the host is online', () => {
    expect(hostSlots(hosted({ slotsTaken: 3 }))).toBe('3 of 4');
    expect(hostSlots(hosted())).toBe('0 of 4');
    expect(hostSlots(hosted({ online: false, slotsTaken: 1 }))).toBeNull();
  });
});

describe('hostInFilter', () => {
  it('calls a host with only idle sandboxes idle, not running', () => {
    const waiting = hosted({ slotsTaken: 1 }, [
      { ...idleSandbox(), lastRun: null },
    ]);

    expect(hostInFilter('running', waiting)).toBe(false);
    expect(hostInFilter('idle', waiting)).toBe(true);
    expect(
      hostInFilter('running', hosted({ runners: [busy('runner_1')] })),
    ).toBe(true);
  });
});

describe('hostSlotsTip', () => {
  it('counts what takes the slots of a host, and the slots still free', () => {
    const warm = (id: string) => ({
      ...idleSandbox({ id, workingCopyKey: null, warmLineId: 'line_1' }),
      lastRun: null,
    });

    expect(
      hostSlotsTip(
        hosted({ runners: [busy('runner_1')], slotsOffered: 1 }, [
          { ...idleSandbox(), lastRun: null },
          warm('sandbox_2'),
          warm('sandbox_3'),
        ]),
      ),
    ).toEqual({
      rows: [
        ['Runs', '1'],
        ['Warm sandboxes', '2'],
        ['Idle sandboxes', '1'],
        ['Free', '1'],
      ],
    });
  });
});

const idle = (over: Partial<IdleSandboxResponseDto> = {}): IdleSandbox => ({
  ...idleSandbox(over),
  lastRun: null,
});

const warmFor = (
  id: string,
  line: string,
  over: Partial<IdleSandboxResponseDto> = {},
): IdleSandbox => idle({ id, workingCopyKey: null, warmLineId: line, ...over });

const shape = (child: HostChild): string =>
  child.kind === 'run'
    ? `run ${child.runner.id}`
    : child.row.sandboxes.map((each) => each.id).join('+');

describe('hostChildren', () => {
  it('keeps a base build in its own row, apart from the warm sandboxes of its line', () => {
    const warm = warmFor('sandbox_w', 'line_1');
    const base = warmFor('sandbox_b', 'line_1', { baseName: 'base-v1' });

    const rows = hostChildren(hosted({}, [warm, base])).flatMap((each) =>
      each.kind === 'sandboxes'
        ? [each.row.sandboxes.map((one) => one.id)]
        : [],
    );

    expect(rows).toEqual([['sandbox_w'], ['sandbox_b']]);
  });

  it('lists runs, starting runs, idle sandboxes, warm sandboxes by line, then the ones that stop', () => {
    const starting = { ...busy('runner_2'), currentRun: null };
    const children = hostChildren(
      hosted({ runners: [starting, busy('runner_1')] }, [
        warmFor('warm_b1', 'line_b'),
        idle({ id: 'stopping', status: 'draining' }),
        warmFor('warm_a1', 'line_a'),
        idle({ id: 'task_1' }),
        warmFor('warm_b2', 'line_b', { status: 'starting' }),
        warmFor('warm_b3', 'line_b'),
      ]),
    );

    expect(children.map(shape)).toEqual([
      'run runner_1',
      'run runner_2',
      'task_1',
      'warm_b2',
      'warm_b1+warm_b3',
      'warm_a1',
      'stopping',
    ]);
  });

  it('keeps warm sandboxes apart that run different images', () => {
    const children = hostChildren(
      hosted({}, [
        warmFor('warm_1', 'line_a'),
        warmFor('warm_2', 'line_a', { image: 'ghcr.io/acme/widgets:1' }),
        warmFor('warm_3', 'line_a'),
      ]),
    );

    expect(children.map(shape)).toEqual(['warm_1+warm_3', 'warm_2']);
  });
});

describe('sandbox rows', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => vi.useRealTimers());

  it('names a task’s sandbox by its last run, calls it idle, and says how long it has waited', () => {
    const sandbox = { ...idle(), lastRun: LEASED_RUN };

    expect(idleSandboxLabel(sandbox)).toBe('Drain the stuck retry queues');
    expect(sandboxStatus(sandbox)).toBe('Idle');
    expect(sandboxActivity({ id: sandbox.id, sandboxes: [sandbox] })).toBe(
      'Idle since 7m ago',
    );
    expect(sandboxStatusTip(sandbox, undefined)).toBe(
      'This sandbox keeps the task’s workspace ready for the next run.',
    );
    expect(idleSandboxLabel({ ...sandbox, lastRun: null })).toBe(
      'Idle sandbox',
    );
  });

  it('calls a warm sandbox starting, then ready, and stopping while it drains', () => {
    const warm = warmFor('sandbox_1', 'line_1');

    expect(sandboxStatus({ ...warm, status: 'starting' })).toBe('Starting');
    expect(sandboxStatus(warm)).toBe('Ready');
    expect(sandboxStatus({ ...warm, status: 'draining' })).toBe('Stopping');
    expect(sandboxStatusTip({ ...warm, status: 'starting' }, 'Delivery')).toBe(
      null,
    );
    expect(sandboxStatusTip(warm, 'Delivery')).toBe(
      'This sandbox has Delivery’s repositories ready for a task’s first run.',
    );
    expect(sandboxStatusTip({ ...warm, status: 'draining' }, 'Delivery')).toBe(
      'Stopping this sandbox frees up its slot once it shuts down.',
    );
  });

  it('calls a base build building until it drains, and says it takes no runs', () => {
    const base = warmFor('sandbox_b', 'line_1', { baseName: 'base-v1' });
    const tip =
      'Building base base-v1. This sandbox can’t accept runs and will stop when the build finishes.';

    expect(sandboxStatus({ ...base, status: 'starting' })).toBe('Building');
    expect(sandboxStatus(base)).toBe('Building');
    expect(sandboxStatus({ ...base, status: 'draining' })).toBe('Stopping');
    expect(sandboxStatusTip({ ...base, status: 'starting' }, 'Delivery')).toBe(
      tip,
    );
    expect(sandboxStatusTip(base, 'Delivery')).toBe(tip);
    expect(sandboxStatusTip({ ...base, status: 'draining' }, 'Delivery')).toBe(
      'Stopping this sandbox frees up its slot once it shuts down.',
    );
  });

  it('counts merged warm sandboxes in the name, and says when the oldest started', () => {
    const row = {
      id: 'sandbox_1',
      sandboxes: [
        warmFor('sandbox_1', 'line_1', {
          startedAt: '2026-08-30T11:40:00.000Z',
        }),
        warmFor('sandbox_2', 'line_1', {
          startedAt: '2026-08-30T11:10:00.000Z',
        }),
      ],
    } as const;

    expect(warmSandboxLabel(5, 'Delivery')).toBe(
      '5 warm sandboxes for Delivery',
    );
    expect(warmSandboxLabel(1, 'Delivery')).toBe('Warm sandbox for Delivery');
    expect(warmSandboxLabel(2, undefined)).toBe('2 warm sandboxes');
    expect(baseBuildLabel('base-v1', 'Delivery')).toBe(
      'Builds base-v1 for Delivery',
    );
    expect(baseBuildLabel('base-v1', undefined)).toBe('Builds base-v1');
    expect(sandboxActivity(row)).toBe('Started 50m ago');
  });

  it('names the harnesses of the host image a sandbox runs', () => {
    const onHost = hosted({
      images: [
        {
          image: 'ghcr.io/acme/runner:main',
          digest: null,
          isDefault: true,
          release: null,
          harnesses: [{ id: 'claude-code', version: '2.1.0' }],
          unavailableReason: null,
        },
      ],
    });

    expect(
      imageHarnesses(onHost, 'ghcr.io/acme/runner:main', [
        { id: 'claude-code', name: 'Claude Code' },
      ]),
    ).toEqual([{ id: 'claude-code', name: 'Claude Code', version: '2.1.0' }]);
    expect(imageHarnesses(onHost, null, undefined)).toEqual([]);
  });
});

describe('withActivity', () => {
  it('nests each runner under the host whose sandbox it runs in, with its run', () => {
    const { hosts, pools } = withActivity(
      {
        hosts: [host()],
        runners: [
          runner({ id: 'runner_1', hostId: 'K7Q2M4ZC3VYH6N5RB8WX1TDJ9P' }),
        ],
        readyToRun: true,
        platformPoolOn: false,
      },
      {
        runners: [{ runnerId: 'runner_1', currentRun: LEASED_RUN }],
        workingCopies: [],
      },
    );

    expect(hosts[0]?.runners.map((each) => each.currentRun)).toEqual([
      LEASED_RUN,
    ]);
    expect(pools).toEqual([]);
  });

  it('gives each idle sandbox the last run of the working copy it keeps', () => {
    const { hosts } = withActivity(
      {
        hosts: [
          host({
            idleSandboxes: [
              idleSandbox(),
              idleSandbox({
                id: 'sandbox_2',
                workingCopyKey: null,
                warmLineId: 'l_1',
              }),
            ],
          }),
        ],
        runners: [],
        readyToRun: true,
        platformPoolOn: false,
      },
      {
        runners: [],
        workingCopies: [
          { workingCopyKey: 'work/task-task_1', lastRun: LEASED_RUN },
        ],
      },
    );

    expect(hosts[0]?.idleSandboxes.map((each) => each.lastRun)).toEqual([
      LEASED_RUN,
      null,
    ]);
  });

  it('gathers the runners no host started under the push pool that started them', () => {
    const { pools } = withActivity(
      {
        hosts: [],
        runners: [
          runner({ id: 'runner_1' }),
          runner({
            id: 'runner_2',
            source: { kind: 'pool', key: 'burst', platform: null },
          }),
          runner({ id: 'runner_3' }),
        ],
        readyToRun: true,
        platformPoolOn: false,
      },
      { runners: [], workingCopies: [] },
    );

    expect(
      pools.map((pool) => [
        pool.source.key,
        pool.runners.map((each) => each.id),
      ]),
    ).toEqual([
      ['ephemeral', ['runner_1', 'runner_3']],
      ['burst', ['runner_2']],
    ]);
  });
});

describe('formatRun', () => {
  it('says what the run does, as the server names it', () => {
    expect(formatRun(LEASED_RUN)).toBe('Drain the stuck retry queues');
    expect(formatRun(JUDGING)).toBe(
      'Judging Implementation on “Incident owners 2/5”',
    );
    expect(formatRun(null)).toBe('No run yet');
  });

  it('says the title is hidden only where the server hides it, in its words', () => {
    expect(formatRun(HIDDEN_RUN)).toBe(
      'Title hidden. This run belongs to a team you’re not on.',
    );
    expect(hiddenRunTip(HIDDEN_RUN)).toBe(
      'Title hidden. This run belongs to a team you’re not on.',
    );
  });

  it('names plainly a run that has neither a title nor a reason it is hidden', () => {
    expect(formatRun({ ...LEASED_RUN, title: null, hiddenReason: null })).toBe(
      'A run',
    );
  });
});

describe('runnerStatus', () => {
  it('says a runner is starting or running', () => {
    const active = runner();

    expect(runnerStatus({ ...active, currentRun: null })).toBe('Starting');
    expect(runnerStatus({ ...active, currentRun: LEASED_RUN })).toBe('Running');
  });
});

describe('hiddenFromViewer', () => {
  it('hides a run only where the server hides it', () => {
    expect(hiddenFromViewer(HIDDEN_RUN)).toBe(true);
    expect(hiddenFromViewer(LEASED_RUN)).toBe(false);
    expect(hiddenFromViewer(JUDGING)).toBe(false);
    expect(hiddenFromViewer(null)).toBe(false);
  });
});

describe('leasedRunPath', () => {
  it('links a replay run to no run, naming it as the server does', () => {
    const replay = {
      ...LEASED_RUN,
      kind: 'replay',
      title: 'A replay run',
      link: null,
    };

    expect(formatRun(replay)).toBe('A replay run');
    expect(leasedRunPath('acme', replay)).toBeNull();
  });

  it('links the run the server says the title links to', () => {
    expect(leasedRunPath('acme', LEASED_RUN)).toBe(
      '/w/acme/team/team_1/runs/run_7',
    );
    expect(leasedRunPath('acme', JUDGING)).toBe(
      '/w/acme/team/team_1/runs/run_7',
    );
    expect(leasedRunPath('acme', HIDDEN_RUN)).toBeNull();
    expect(leasedRunPath('acme', null)).toBeNull();
  });
});

describe('onlineCount', () => {
  it('counts only the hosts still online', () => {
    expect(
      onlineCount({
        hosts: [hosted(), hosted({ online: false })],
        pools: [],
        readyToRun: true,
        platformPoolOn: false,
      }),
    ).toBe(1);
  });
});

describe('sourceLabel', () => {
  it('names the pool or trust, or says it is gone', () => {
    expect(
      sourceLabel({ kind: 'pool', key: 'build-farm', platform: null }),
    ).toBe('Pool build-farm');
    expect(sourceLabel({ kind: 'trust', key: null, platform: null })).toBe(
      'Trust deleted',
    );
  });
});

describe('suggestedPoolName', () => {
  it('suggests self-hosted while no pool has that name', () => {
    expect(suggestedPoolName([])).toBe('self-hosted');
    expect(suggestedPoolName(['self-hosted-2', 'gpu'])).toBe('self-hosted');
  });

  it('numbers the suggestion from 2 once self-hosted is taken', () => {
    expect(suggestedPoolName(['self-hosted'])).toBe('self-hosted-2');
  });

  it('suggests the first number no pool has yet', () => {
    expect(
      suggestedPoolName(['self-hosted', 'self-hosted-2', 'self-hosted-4']),
    ).toBe('self-hosted-3');
  });
});

describe('platformPoolTip', () => {
  it('says that the pool takes no runs that use secrets until the operator allows them', () => {
    const noSecrets =
      'Runs that use secrets are disabled for this pool. The deployment operator can enable them.';
    const canRun = 'supports runs that need secret injection.';
    const refusing = platformPoolTip({
      egress: true,
      allowsSecrets: false,
      hasProvisioner: true,
    });
    const allowing = platformPoolTip({
      egress: true,
      allowsSecrets: true,
      hasProvisioner: true,
    });

    expect(refusing).toContain(noSecrets);
    expect(refusing).not.toContain(canRun);
    expect(allowing).toContain(canRun);
    expect(allowing).not.toContain(noSecrets);
    expect(
      platformPoolTip({
        egress: false,
        allowsSecrets: false,
        hasProvisioner: true,
      }),
    ).toContain(noSecrets);
  });

  it('says only that the pool takes no new work while this deployment has no platform provisioner', () => {
    for (const egress of [false, true]) {
      for (const allowsSecrets of [false, true]) {
        expect(
          platformPoolTip({ egress, allowsSecrets, hasProvisioner: false }),
        ).toBe(
          'This pool can’t accept new work because the deployment has no platform provisioner.',
        );
      }
    }
  });
});
