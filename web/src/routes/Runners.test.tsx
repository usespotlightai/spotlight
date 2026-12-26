import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { Runners } from '@/routes/Runners';

const fleet = vi.fn<(...args: unknown[]) => unknown>();
const failing = vi.fn<() => boolean>();
const refetch = vi.fn();
const role = vi.fn<(...args: unknown[]) => unknown>();

const pools = vi.fn(() => [] as unknown[]);

vi.mock('@/hooks/usePlatformPool', () => ({
  usePlatformPool: () => null,
}));

vi.mock('@/hooks/api/useRunners', () => ({
  runnerKeys: {
    all: ['runners'],
    forWorkspace: (slug?: string) => ['runners', slug ?? null],
  },
  useRunners: () => ({
    data: fleet(),
    isPending: fleet() === undefined,
    errorUpdateCount: failing() ? 1 : 0,
    isFetching: false,
    refetch,
  }),
}));

const deleteHosts = vi.fn();

vi.mock('@/hooks/api/useDeleteHosts', () => ({
  useDeleteHosts: () => ({ mutate: deleteHosts, isPending: false }),
}));

vi.mock('@/hooks/api/useWorkspace', () => ({
  useWorkspace: () => ({ data: { id: 'workspace_acme', role: role() } }),
}));

vi.mock('@/hooks/api/useLineNames', () => ({
  useLineNames: () => new Map([['line_delivery', 'Delivery']]),
}));

vi.mock('@/hooks/api/useRunnerPools', () => ({
  useRunnerPools: () => ({ data: pools() }),
}));

vi.mock('@/hooks/api/useHarnesses', () => ({
  useHarnesses: () => ({
    data: [
      { id: 'claude-code', name: 'Claude Code' },
      { id: 'other', name: 'Other Harness' },
    ],
  }),
}));

const DIGEST =
  'a3f9c2e17b4d58f6e0c1a2b3d4e5f60718293a4b5c6d7e8f9a0b1c2d3e4f5a6b';

const image = (over: Record<string, unknown> = {}) => ({
  image: 'ghcr.io/usespotlightai/spotlight-runner:v0.3.0',
  digest: `ghcr.io/usespotlightai/spotlight-runner@sha256:${DIGEST}`,
  isDefault: true,
  release: 'v0.3.0',
  harnesses: [{ id: 'claude-code', version: '2.1.270' }],
  unavailableReason: null,
  ...over,
});

const host = (over: Record<string, unknown> = {}) => ({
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
  images: [image()],
  firstHeartbeatAt: '2026-08-20T09:00:00.000Z',
  onlineSince: '2026-08-29T09:00:00.000Z',
  lastHeartbeatAt: '2026-08-29T12:00:00.000Z',
  online: true,
  runners: [],
  ...over,
});

const pushPool = (over: Record<string, unknown> = {}) => ({
  source: { kind: 'pool', key: 'ephemeral', platform: null },
  runners: [provisioned(over)],
});

const LEASED_RUN = {
  id: 'run_1',
  state: 'running',
  kind: 'task',
  teamId: 'team_1',
  title: 'Drain the stuck retry queues',
  hiddenReason: null,
  link: { runId: 'run_1', teamId: 'team_1' },
};

const provisioned = (over: Record<string, unknown> = {}) => ({
  id: 'runner_cloud_1',
  source: { kind: 'pool', key: 'ephemeral', platform: null },
  hostId: null,
  image: null,
  harnesses: ['claude-code'],
  startedAt: '2026-08-29T12:00:00.000Z',
  lastHeartbeatAt: '2026-08-29T12:00:00.000Z',
  currentRun: LEASED_RUN,
  ...over,
});

const onHost = (id: string, over: Record<string, unknown> = {}) =>
  provisioned({
    id,
    hostId: 'K7Q2M4ZC3VYH6N5RB8WX1TDJ9P',
    image: 'ghcr.io/usespotlightai/spotlight-runner:v0.3.0',
    ...over,
  });

const idleSandbox = (over: Record<string, unknown> = {}) => ({
  id: 'sandbox_1',
  key: 'work/task-task_1',
  warmLineId: null,
  baseName: null,
  image: 'ghcr.io/usespotlightai/spotlight-runner:v0.3.0',
  status: 'ready',
  idleSince: '2026-08-29T12:00:00.000Z',
  startedAt: '2026-08-29T11:00:00.000Z',
  lastRun: { ...LEASED_RUN, state: 'completed' },
  ...over,
});

const listing = (hosts: unknown[], pools: unknown[] = []) =>
  fleet.mockReturnValue({ hosts, pools });

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/w/acme/settings/runners']}>
      <Routes>
        <Route path="/w/:slug/settings/runners" element={<Runners />} />
      </Routes>
    </MemoryRouter>,
  );

describe('Runners', () => {
  beforeEach(() => {
    localStorage.clear();
    failing.mockReturnValue(false);
    refetch.mockClear();
    deleteHosts.mockClear();
    role.mockReturnValue('owner');
  });

  it('deletes the selected hosts from the pill', async () => {
    const person = userEvent.setup();
    listing([
      host(),
      host({ id: 'K7Q2M4ZC3VYH6N5RB8WX1TDJ9Q', name: 'build-box-2' }),
    ]);

    renderPage();

    expect(screen.queryByText(/selected/)).not.toBeInTheDocument();

    await person.click(
      screen.getByRole('checkbox', { name: 'Select build-box-2' }),
    );

    expect(screen.getByText('1 selected')).toBeInTheDocument();

    await person.click(screen.getByRole('button', { name: 'Delete' }));

    expect(deleteHosts).toHaveBeenCalledWith(
      { slug: 'acme', hostIds: ['K7Q2M4ZC3VYH6N5RB8WX1TDJ9Q'] },
      expect.anything(),
    );
  });

  it('offers no selection to somebody who cannot manage runners', () => {
    role.mockReturnValue('member');
    listing([host()]);

    renderPage();

    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('keeps the shape of a host while they load', () => {
    fleet.mockReturnValue(undefined);

    renderPage();

    expect(
      screen.getByRole('status', { name: 'Loading the hosts' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Name')).toBeInTheDocument();
    expect(screen.queryByText(/No hosts yet/)).not.toBeInTheDocument();
  });

  it('says the runners could not be loaded, and tries again on request', async () => {
    const person = userEvent.setup();
    fleet.mockReturnValue(undefined);
    failing.mockReturnValue(true);

    renderPage();

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Runners could not be loaded.',
    );
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.queryByText(/No hosts yet/)).not.toBeInTheDocument();

    await person.click(screen.getByRole('button', { name: 'Try again' }));

    expect(refetch).toHaveBeenCalled();
  });

  it('says what each host can run, and which pool or trust it serves', () => {
    listing([host()]);

    renderPage();

    expect(screen.getByText('build-box-1')).toBeInTheDocument();
    expect(screen.getByText('Pool build-farm')).toBeInTheDocument();
    expect(screen.getByText('Claude Code 2.1.270')).toBeInTheDocument();
  });

  it('names a host’s default image, and counts the others', () => {
    listing([
      host({
        images: [
          image({ isDefault: false, image: 'ghcr.io/acme/api-runner:main' }),
          image(),
        ],
      }),
    ]);

    renderPage();

    const named = screen.getByText('spotlight-runner:v0.3.0');
    expect(named.parentElement).toHaveAttribute(
      'title',
      expect.stringContaining('ghcr.io/acme/api-runner:main'),
    );
    expect(screen.getByText('+1')).toBeInTheDocument();
  });

  it('says a host cannot use an image, and why', async () => {
    listing([
      host({
        images: [
          image(),
          image({
            image: 'ghcr.io/acme/legacy-runner:2025',
            isDefault: false,
            release: null,
            harnesses: [{ id: 'other', version: null }],
            unavailableReason:
              'Runner doesn’t report its release number. Minimum version required: v0.3.0',
          }),
        ],
      }),
    ]);

    renderPage();

    await userEvent.hover(screen.getByText('1 unavailable'));

    expect(
      await screen.findByText(
        'Runner doesn’t report its release number. Minimum version required: v0.3.0',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText('Other Harness')).not.toBeInTheDocument();
  });

  it('shows the default image as unavailable when the host cannot pull it', async () => {
    const reason =
      "Image can't be pulled. Error: unauthorized: authentication required";
    listing([host({ images: [image({ unavailableReason: reason })] })]);

    renderPage();

    await userEvent.hover(await screen.findByText('spotlight-runner:v0.3.0'));

    expect(await screen.findByText(reason)).toBeInTheDocument();
    expect(screen.queryByText(/unavailable$/)).not.toBeInTheDocument();
  });

  it('says the control plane gives a host on an old release no work, and how to update it', async () => {
    const reason =
      'Host is on release v0.4.3. Minimum release required: v0.5.1. Update it with: spotlight update';
    listing([host({ release: 'v0.4.3', unavailableReason: reason })]);

    renderPage();

    await userEvent.hover(screen.getByText('v0.4.3'));

    expect(await screen.findByText(reason)).toBeInTheDocument();
  });

  it('shows a dash for a host whose images hold no harness', async () => {
    listing([host({ images: [image({ harnesses: [] })] })]);

    renderPage();

    expect(await screen.findByText('–')).toBeInTheDocument();
    expect(screen.queryByText('None')).not.toBeInTheDocument();
  });

  it('names a host serving a trust by the trust', () => {
    listing([
      host({ source: { kind: 'trust', key: 'production', platform: null } }),
    ]);

    renderPage();

    expect(screen.getByText('Trust production')).toBeInTheDocument();
  });

  it('names every harness a host serves, once', () => {
    listing([
      host({
        images: [
          image({
            harnesses: [
              { id: 'claude-code', version: null },
              { id: 'other', version: null },
            ],
          }),
          image({
            image: 'ghcr.io/acme/api-runner:main',
            isDefault: false,
            harnesses: [
              { id: 'claude-code', version: null },
              { id: 'third', version: null },
            ],
          }),
        ],
      }),
    ]);

    renderPage();

    expect(screen.getAllByText('Claude Code')).toHaveLength(1);
    expect(screen.getByText('Other Harness')).toBeInTheDocument();
    expect(screen.getByText('third')).toBeInTheDocument();
  });

  it('says how busy each host is, and which one is offline', () => {
    listing([
      host({
        runners: [onHost('runner_1'), onHost('runner_2')],
        slotsTaken: 3,
      }),
      host({ id: 'second-host-id', name: 'idle-box' }),
      host({ id: 'third-host-id', name: 'gone-box', online: false }),
    ]);

    renderPage();

    const hosts = within(
      screen.getByRole('region', { name: 'Hosts and push pools' }),
    );
    expect(hosts.getByText('Running 2')).toBeInTheDocument();
    expect(hosts.getByText('3 of 4')).toBeInTheDocument();
    expect(hosts.getByText('Idle')).toBeInTheDocument();
    expect(hosts.getByText('Offline')).toBeInTheDocument();
  });

  it('says when a host came online, or when it sent its last heartbeat', () => {
    listing([
      host(),
      host({ id: 'third-host-id', name: 'gone-box', online: false }),
    ]);

    renderPage();

    expect(screen.getByText(/^Online since/)).toBeInTheDocument();
    expect(screen.getByText(/^Last heartbeat/)).toBeInTheDocument();
  });

  it('offers to add the first host on its own page', () => {
    listing([]);

    renderPage();

    expect(screen.getByText(/No hosts yet/)).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Add the first host' }),
    ).toHaveAttribute('href', '/w/acme/settings/runners/new');
  });

  it('tells a member who can add a computer, offering no pool', () => {
    listing([]);
    role.mockReturnValue('member');

    renderPage();

    expect(
      screen.getByText(/Only workspace owners and admins/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'Add the first host' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'Add a host' }),
    ).not.toBeInTheDocument();
  });

  it('offers to add another host on its own page', () => {
    listing([host()]);

    renderPage();

    expect(screen.getByRole('link', { name: 'Add a host' })).toHaveAttribute(
      'href',
      '/w/acme/settings/runners/new',
    );
  });

  it('nests each runner under its host, linking to the run it works on', () => {
    listing([host({ runners: [onHost('runner_1')], slotsTaken: 1 })]);

    renderPage();

    const nested = within(
      screen.getByRole('list', { name: 'Runners on build-box-1' }),
    );
    expect(
      nested.getByRole('link', { name: 'Drain the stuck retry queues' }),
    ).toHaveAttribute('href', '/w/acme/team/team_1/runs/run_1');
  });

  it('says what work for a task does, linking to the run it is for, and hides nothing the viewer reads', () => {
    listing([
      host({
        slotsTaken: 1,
        runners: [
          provisioned({
            id: 'runner_1',
            hostId: 'K7Q2M4ZC3VYH6N5RB8WX1TDJ9P',
            currentRun: {
              ...LEASED_RUN,
              id: 'run_judge',
              kind: 'session',
              title: 'Judging Implementation on “Incident owners 2/5”',
              link: { runId: 'run_1', teamId: 'team_1' },
            },
          }),
        ],
      }),
    ]);

    renderPage();

    const nested = within(
      screen.getByRole('list', { name: 'Runners on build-box-1' }),
    );
    expect(
      nested.getByRole('link', {
        name: 'Judging Implementation on “Incident owners 2/5”',
      }),
    ).toHaveAttribute('href', '/w/acme/team/team_1/runs/run_1');
    expect(nested.queryByText(/Title hidden/)).not.toBeInTheDocument();
  });

  it('nests the idle sandboxes under their host: a task’s one by its last run, a warm one by its line', () => {
    listing([
      host({
        slotsTaken: 4,
        idleSandboxes: [
          idleSandbox(),
          idleSandbox({
            id: 'sandbox_2',
            key: null,
            warmLineId: 'line_delivery',
            lastRun: null,
          }),
          idleSandbox({
            id: 'sandbox_3',
            key: null,
            warmLineId: 'line_gone',
            status: 'starting',
            lastRun: null,
          }),
          idleSandbox({
            id: 'sandbox_4',
            key: null,
            warmLineId: 'line_delivery',
            status: 'draining',
            lastRun: null,
          }),
        ],
      }),
    ]);

    renderPage();

    const nested = within(
      screen.getByRole('list', { name: 'Runners on build-box-1' }),
    );
    expect(
      nested.getByRole('link', { name: 'Drain the stuck retry queues' }),
    ).toHaveAttribute('href', '/w/acme/team/team_1/runs/run_1');
    expect(nested.getByText('Idle')).toHaveAccessibleDescription(
      'Sandbox holds this task’s workspace for its next run.',
    );
    expect(nested.getByText(/^Idle since/)).toBeInTheDocument();
    expect(nested.getAllByText('Warm sandbox for Delivery')).toHaveLength(2);
    expect(nested.getByText('Ready')).toHaveAccessibleDescription(
      'Sandbox has Delivery’s repositories set up. It takes the first run of a task on this line.',
    );
    expect(nested.getByText('Warm sandbox')).toBeInTheDocument();
    expect(nested.getByText('Starting')).toBeInTheDocument();
    expect(nested.getByText('Stopping')).toHaveAccessibleDescription(
      'Spotlight stops this sandbox. Its slot is free when it stops.',
    );
    expect(
      nested.getAllByRole('listitem').map((row) => row.textContent),
    ).toEqual([
      expect.stringMatching(/^Drain the stuck retry queuesIdle/),
      expect.stringMatching(/^Warm sandbox for DeliveryReady/),
      expect.stringMatching(/^Warm sandboxStarting/),
      expect.stringMatching(/^Warm sandbox for DeliveryStopping/),
    ]);
    expect(screen.getByText('4 of 4')).toBeInTheDocument();
  });

  it('gives one row to each thing that takes a slot, merging warm sandboxes of one line', () => {
    listing([
      host({
        capacity: 6,
        slotsTaken: 6,
        slotsOffered: 0,
        runners: [onHost('runner_1')],
        idleSandboxes: ['w1', 'w2', 'w3', 'w4', 'w5'].map((id, at) =>
          idleSandbox({
            id,
            key: null,
            warmLineId: 'line_delivery',
            startedAt: `2026-08-29T11:0${at}:00.000Z`,
            lastRun: null,
          }),
        ),
      }),
    ]);

    renderPage();

    const hosts = within(
      screen.getByRole('region', { name: 'Hosts and push pools' }),
    );
    const nested = within(
      screen.getByRole('list', { name: 'Runners on build-box-1' }),
    );
    const rows = nested.getAllByRole('listitem');

    expect(hosts.getByText('Running 1')).toBeInTheDocument();
    expect(hosts.getByText('6 of 6')).toHaveAccessibleDescription(
      'Runs: 1. Warm sandboxes: 5. Idle sandboxes: 0. Free: 0.',
    );
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByText('Running')).toBeInTheDocument();
    expect(within(rows[0]).getByText('1')).toBeInTheDocument();
    expect(
      within(rows[1]).getByText('5 warm sandboxes for Delivery'),
    ).toBeInTheDocument();
    expect(within(rows[1]).getByText('5')).toBeInTheDocument();
    expect(
      within(rows[1]).getByText('spotlight-runner:v0.3.0'),
    ).toBeInTheDocument();
    expect(
      within(rows[1]).getByText('Claude Code 2.1.270'),
    ).toBeInTheDocument();
  });

  it('hides the run of a team the viewer cannot read behind a blurred stand-in, saying why', () => {
    listing([
      host({
        slotsTaken: 1,
        runners: [
          provisioned({
            id: 'runner_1',
            hostId: 'K7Q2M4ZC3VYH6N5RB8WX1TDJ9P',
            currentRun: {
              ...LEASED_RUN,
              title: null,
              hiddenReason:
                'Title hidden. This run belongs to a team you’re not on.',
              link: null,
            },
          }),
        ],
      }),
    ]);

    renderPage();

    const nested = within(
      screen.getByRole('list', { name: 'Runners on build-box-1' }),
    );
    expect(
      nested.getByText(
        'Title hidden. This run belongs to a team you’re not on.',
      ),
    ).toBeInTheDocument();
    expect(nested.queryByRole('link')).not.toBeInTheDocument();
    expect(
      document.querySelector('[data-slot="hidden-run"] [aria-hidden]'),
    ).toHaveClass('blur-[3px]');
  });

  it('nests the runners a push pool started under that pool, naming runs it cannot open', () => {
    listing(
      [host()],
      [
        pushPool({
          currentRun: {
            ...LEASED_RUN,
            kind: 'session',
            title: 'Checking proposed memories',
            link: null,
          },
        }),
      ],
    );

    renderPage();

    expect(screen.getByText('ephemeral')).toBeInTheDocument();
    expect(screen.getByText('Push pool')).toBeInTheDocument();
    const nested = within(
      screen.getByRole('list', { name: 'Runners on ephemeral' }),
    );
    expect(nested.getByText('Checking proposed memories')).toBeInTheDocument();
    expect(nested.queryByRole('link')).not.toBeInTheDocument();
  });

  it('says when a push pool goes out through an egress', () => {
    pools.mockReturnValueOnce([
      { key: 'ephemeral', provision: { egress: 'spotlight' } },
    ]);
    listing([host()], [pushPool()]);

    renderPage();

    expect(screen.getByText('Push pool with egress')).toBeInTheDocument();
  });

  it('names the Spotlight pool, and says that its runs go out through the Spotlight egress', () => {
    const platform = {
      kind: 'pool',
      key: 'spotlight',
      platform: { egress: true, allowsSecrets: true, hasProvisioner: true },
    };
    listing(
      [host()],
      [{ source: platform, runners: [provisioned({ source: platform })] }],
    );

    renderPage();

    expect(screen.getByText('spotlight')).toBeInTheDocument();
    expect(screen.getByText('Spotlight pool with egress')).toBeInTheDocument();
    expect(screen.queryByText('Push pool')).not.toBeInTheDocument();
  });

  it('names the Spotlight pool with no egress', () => {
    const platform = {
      kind: 'pool',
      key: 'spotlight',
      platform: { egress: false, allowsSecrets: false, hasProvisioner: true },
    };
    listing(
      [host()],
      [{ source: platform, runners: [provisioned({ source: platform })] }],
    );

    renderPage();

    expect(screen.getByText('Spotlight pool')).toBeInTheDocument();
  });

  it('shows only the hosts in the chosen filter, and remembers it', async () => {
    const person = userEvent.setup();
    listing(
      [
        host({ runners: [onHost('runner_1')], slotsTaken: 1 }),
        host({
          id: 'second-host-id',
          name: 'idle-box',
          slotsTaken: 1,
          idleSandboxes: [idleSandbox()],
        }),
        host({ id: 'third-host-id', name: 'gone-box', online: false }),
      ],
      [pushPool()],
    );

    renderPage();

    await person.click(screen.getByRole('button', { name: 'Idle' }));

    expect(screen.getByText('idle-box')).toBeInTheDocument();
    expect(screen.queryByText('build-box-1')).not.toBeInTheDocument();
    expect(screen.queryByText('gone-box')).not.toBeInTheDocument();
    expect(screen.queryByText('ephemeral')).not.toBeInTheDocument();
    expect(localStorage.getItem('spotlight.runner-filter')).toBe('idle');

    await person.click(screen.getByRole('button', { name: 'Running' }));

    expect(screen.getByText('build-box-1')).toBeInTheDocument();
    expect(screen.getByText('ephemeral')).toBeInTheDocument();
    expect(screen.queryByText('idle-box')).not.toBeInTheDocument();
  });

  it('says when no host is in the chosen filter', async () => {
    const person = userEvent.setup();
    listing([host()]);

    renderPage();

    await person.click(screen.getByRole('button', { name: 'Offline' }));

    expect(screen.getByText('All hosts are online.')).toBeInTheDocument();
  });
});
