import { RunnerHost } from '@runners/domain/aggregates/runner-host.aggregate';
import { HostStartedReportingSandbox } from '@runners/domain/events/host-started-reporting-sandbox.event';
import { HostStoppedReportingSandbox } from '@runners/domain/events/host-stopped-reporting-sandbox.event';
import { HostInUseError } from '@runners/domain/exceptions/host-in-use.error';
import { BootId } from '@runners/domain/value-objects/boot-id.vo';
import { CredentialSource } from '@runners/domain/value-objects/credential-source.vo';
import { HostId } from '@runners/domain/value-objects/host-id.vo';
import type { ReportedImage } from '@runners/domain/value-objects/host-image.vo';
import { HostReport } from '@runners/domain/value-objects/host-report.vo';
import { SandboxReport } from '@runners/domain/value-objects/sandbox-report.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const FIRST_HEARTBEAT = new Date('2026-09-24T10:00:00.000Z');

const later = (ms: number): Date => new Date(FIRST_HEARTBEAT.getTime() + ms);

const HOST = HostId.of('01J8ZQ4Y7N3K5V2W9X6RTBHCDE');

const THROUGH_POOL = CredentialSource.of('pool', 'pool_1');

const THROUGH_TRUST = CredentialSource.of('trust', 'trust_1');

const CLAUDE_CODE = { id: 'claude-code', models: [] };

const READY = [
  {
    image: 'ghcr.io/usespotlightai/spotlight-runner:1.0.0',
    isDefault: true,
    harnesses: [CLAUDE_CODE],
  },
];

type Images = Parameters<typeof HostReport.of>[0]['images'];

const FIRST_BOOT = BootId.of('boot_1');

const NEXT_BOOT = BootId.of('boot_2');

const reportOf = (running: string[] = [], images: Images = []) =>
  HostReport.of({
    name: 'build-box',
    release: '0.9.0',
    containerRuntime: 'docker',
    capacity: 4,
    running,
    images,
  });

const sandboxesOf = (sandboxes: string[] = [], stopping = false) =>
  SandboxReport.of({ sandboxes, stopping });

const firstHeartbeat = (images: Images = [], sandboxes: string[] = []) =>
  RunnerHost.fromHeartbeat({
    id: HOST,
    workspaceId: WorkspaceId.of('ws_1'),
    source: THROUGH_POOL,
    bootId: FIRST_BOOT,
    report: reportOf([], images),
    sandboxes: sandboxesOf(sandboxes),
    at: FIRST_HEARTBEAT,
  });

const kindsOf = (host: RunnerHost) =>
  host.pullEvents().map((each) => each.kind);

const rehydrated = (
  over: {
    version?: number;
    firstHeartbeatAt?: Date;
    onlineSince?: Date;
    lastHeartbeatAt?: Date;
  } = {},
) =>
  RunnerHost.rehydrate({
    id: HOST,
    workspaceId: WorkspaceId.of('ws_1'),
    source: THROUGH_POOL,
    bootId: FIRST_BOOT,
    report: reportOf(),
    sandboxes: sandboxesOf(),
    firstHeartbeatAt: over.firstHeartbeatAt ?? FIRST_HEARTBEAT,
    onlineSince: over.onlineSince ?? over.firstHeartbeatAt ?? FIRST_HEARTBEAT,
    lastHeartbeatAt: over.lastHeartbeatAt ?? FIRST_HEARTBEAT,
    version: over.version ?? 3,
  });

const reportedThrough = (
  host: RunnerHost,
  source: CredentialSource,
  at: Date,
  running: string[] = [],
  workspaceId = WorkspaceId.of('ws_1'),
  images: Images = [],
  sandboxes = sandboxesOf(),
) =>
  host.reportThrough({
    source,
    workspaceId,
    bootId: FIRST_BOOT,
    report: reportOf(running, images),
    sandboxes,
    at,
  });

const reportedIn = (host: RunnerHost, bootId: BootId, at: Date) =>
  host.reportThrough({
    source: THROUGH_POOL,
    workspaceId: WorkspaceId.of('ws_1'),
    bootId,
    report: reportOf(),
    sandboxes: sandboxesOf(),
    at,
  });

const reportingSandboxes = (
  host: RunnerHost,
  at: Date,
  sandboxes: string[],
  stopping = false,
  source = THROUGH_POOL,
) =>
  reportedThrough(
    host,
    source,
    at,
    [],
    WorkspaceId.of('ws_1'),
    [],
    sandboxesOf(sandboxes, stopping),
  );

const reportedReady = (host: RunnerHost, source: CredentialSource, at: Date) =>
  reportedThrough(host, source, at, [], WorkspaceId.of('ws_1'), READY);

describe('RunnerHost', () => {
  it('has updated an image since a sandbox made from an older digest of it, until it reports none', () => {
    const image = RunnerImage.of('ghcr.io/acme/runner:main');
    const made = RunnerImage.of(`ghcr.io/acme/runner@sha256:${'a'.repeat(64)}`);
    const served = `ghcr.io/acme/runner@sha256:${'b'.repeat(64)}`;
    const host = firstHeartbeat([
      {
        image: image.value,
        digest: served,
        isDefault: true,
        harnesses: [CLAUDE_CODE],
      },
    ]);

    expect(host.updatedImageSince(image, made)).toBe(true);
    expect(host.updatedImageSince(image, RunnerImage.of(served))).toBe(false);
    expect(
      host.updatedImageSince(RunnerImage.of('ghcr.io/acme/other:main'), made),
    ).toBe(false);
    expect(firstHeartbeat(READY).updatedImageSince(image, made)).toBe(false);
  });

  it('has another default image than one it can start now, but not while its default image cannot start', () => {
    const old = RunnerImage.of('ghcr.io/acme/runner:1');
    const image = (name: string, over: Partial<ReportedImage> = {}) => ({
      image: name,
      isDefault: false,
      harnesses: [CLAUDE_CODE],
      ...over,
    });
    const next = image('ghcr.io/acme/runner:2', { isDefault: true });

    expect(firstHeartbeat([next]).hasOtherDefaultThan(old)).toBe(true);
    expect(
      firstHeartbeat([next]).hasOtherDefaultThan(RunnerImage.of(next.image)),
    ).toBe(false);
    expect(
      firstHeartbeat([
        { ...next, unavailableReason: 'gone' },
      ]).hasOtherDefaultThan(old),
    ).toBe(false);
    expect(firstHeartbeat([]).hasOtherDefaultThan(old)).toBe(false);
  });

  it('keeps what it has to say from before when it changes again', () => {
    const ready = firstHeartbeat(READY, ['sandbox_1']);
    const changed = reportingSandboxes(ready, later(1_000), []);

    expect(kindsOf(changed)).toEqual([
      'runner-host.became-ready',
      'runner-host.stopped-reporting-sandbox',
    ]);
  });

  it('has its first and last heartbeat when it first reports, at its first version', () => {
    const host = firstHeartbeat();

    expect(host.firstHeartbeatAt).toEqual(FIRST_HEARTBEAT);
    expect(host.lastHeartbeatAt).toEqual(FIRST_HEARTBEAT);
    expect(host.report.name).toBe('build-box');
    expect(host.version).toBe(0);
  });

  it('takes each later report through the same way whole, as its last heartbeat', () => {
    const reported = reportedThrough(
      firstHeartbeat(),
      THROUGH_POOL,
      later(30_000),
      ['runner_1'],
    );

    expect(reported.report.running.map((each) => each.value)).toEqual([
      'runner_1',
    ]);
    expect(reported.firstHeartbeatAt).toEqual(FIRST_HEARTBEAT);
    expect(reported.lastHeartbeatAt).toEqual(later(30_000));
    expect(reported.hasSource(THROUGH_POOL)).toBe(true);
  });

  it('is online since it first reports', () => {
    expect(firstHeartbeat().onlineSince).toEqual(FIRST_HEARTBEAT);
  });

  it('stays online since then while the same boot keeps sending heartbeats', () => {
    const reported = reportedThrough(
      reportedThrough(firstHeartbeat(), THROUGH_POOL, later(60_000)),
      THROUGH_POOL,
      later(120_000),
    );

    expect(reported.onlineSince).toEqual(FIRST_HEARTBEAT);
  });

  it('is online again from a report with a new boot id, however soon it comes', () => {
    const restarted = reportedIn(firstHeartbeat(), NEXT_BOOT, later(5_000));

    expect(restarted.bootId).toEqual(NEXT_BOOT);
    expect(restarted.onlineSince).toEqual(later(5_000));
    expect(restarted.firstHeartbeatAt).toEqual(FIRST_HEARTBEAT);
  });

  it('is online again when it sends a heartbeat after it was offline', () => {
    const back = reportedThrough(
      firstHeartbeat(),
      THROUGH_POOL,
      later(10 * 60_000),
    );

    expect(back.onlineSince).toEqual(later(10 * 60_000));
  });

  it('stays online since its restart when the boot before it reports late', () => {
    const late = reportedIn(
      reportedIn(firstHeartbeat(), NEXT_BOOT, later(30_000)),
      FIRST_BOOT,
      later(10_000),
    );

    expect(late.bootId).toEqual(NEXT_BOOT);
    expect(late.onlineSince).toEqual(later(30_000));
    expect(reportedIn(late, NEXT_BOOT, later(60_000)).onlineSince).toEqual(
      later(30_000),
    );
  });

  it('keeps the newer report over one that arrives late', () => {
    const reported = reportedThrough(
      reportedThrough(firstHeartbeat(), THROUGH_POOL, later(30_000), [
        'runner_1',
      ]),
      THROUGH_POOL,
      later(10_000),
    );

    expect(reported.lastHeartbeatAt).toEqual(later(30_000));
    expect(reported.report.running).toHaveLength(1);
  });

  it('ignores a late report, even from a new boot id', () => {
    const late = reportedIn(
      reportedThrough(firstHeartbeat(), THROUGH_POOL, later(30_000)),
      NEXT_BOOT,
      later(10_000),
    );

    expect(late.bootId).toEqual(FIRST_BOOT);
    expect(late.onlineSince).toEqual(FIRST_HEARTBEAT);
  });

  it('takes nothing from a report no later than the last, so there is nothing to save', () => {
    const reported = reportedThrough(
      firstHeartbeat(),
      THROUGH_POOL,
      later(30_000),
    );

    expect(reportedIn(reported, NEXT_BOOT, later(30_000))).toBe(reported);
    expect(reportedIn(reported, NEXT_BOOT, later(10_000))).toBe(reported);
  });

  it('carries the version it was read at through a report', () => {
    expect(
      reportedThrough(rehydrated(), THROUGH_POOL, later(30_000)).version,
    ).toBe(3);
    expect(
      reportedThrough(rehydrated(), THROUGH_TRUST, later(90_000)).version,
    ).toBe(3);
  });

  it('is in use while it is still online through another pool or trust', () => {
    expect(() =>
      reportedThrough(firstHeartbeat(), THROUGH_TRUST, later(89_999)),
    ).toThrow(HostInUseError);
  });

  it('is re-homed through another pool or trust of its workspace once it is offline there', () => {
    const rehomed = reportedThrough(
      firstHeartbeat(),
      THROUGH_TRUST,
      later(90_000),
      ['runner_1'],
    );

    expect(rehomed.hasSource(THROUGH_TRUST)).toBe(true);
    expect(rehomed.hasSource(THROUGH_POOL)).toBe(false);
    expect(rehomed.workspaceId.value).toBe('ws_1');
    expect(rehomed.firstHeartbeatAt).toEqual(later(90_000));
    expect(rehomed.onlineSince).toEqual(later(90_000));
    expect(rehomed.lastHeartbeatAt).toEqual(later(90_000));
    expect(rehomed.report.running).toHaveLength(1);
  });

  it('is never moved into another workspace, however long it has been offline', () => {
    expect(() =>
      reportedThrough(
        firstHeartbeat(),
        THROUGH_TRUST,
        later(24 * 3_600_000),
        [],
        WorkspaceId.of('ws_2'),
      ),
    ).toThrow(HostInUseError);
  });

  it('is online for a minute and a half after it last reported', () => {
    const host = firstHeartbeat();

    expect(host.isOnlineAt(later(89_999))).toBe(true);
    expect(host.isOnlineAt(later(90_000))).toBe(false);
    expect(
      reportedThrough(host, THROUGH_POOL, later(60_000)).isOnlineAt(
        later(120_000),
      ),
    ).toBe(true);
  });

  it('becomes stale a day after it last reported', () => {
    const DAY = 24 * 60 * 60_000;

    expect(RunnerHost.staleBefore(later(DAY))).toEqual(FIRST_HEARTBEAT);
  });

  it('tells whether a host with its last heartbeat at a moment is online now, by the same rule as a stored host', () => {
    expect(RunnerHost.isOnline(FIRST_HEARTBEAT, later(89_999))).toBe(true);
    expect(RunnerHost.isOnline(FIRST_HEARTBEAT, later(90_000))).toBe(false);
  });

  it('has as its source only the pool or trust of its first report', () => {
    const host = firstHeartbeat();

    expect(host.hasSource(CredentialSource.of('pool', 'pool_1'))).toBe(true);
    expect(host.hasSource(CredentialSource.of('pool', 'pool_2'))).toBe(false);
    expect(host.hasSource(CredentialSource.of('trust', 'pool_1'))).toBe(false);
  });

  it('becomes ready when it first reports an image with a harness', () => {
    const host = firstHeartbeat(READY);

    expect(host.supportsAHarness).toBe(true);
    expect(kindsOf(host)).toEqual(['runner-host.became-ready']);
  });

  it('does not serve on a report with no image, an unavailable image or an image without a harness', () => {
    for (const images of [
      [],
      [{ ...READY[0], unavailableReason: 'pull access denied' }],
      [{ ...READY[0], harnesses: [] }],
    ] as Images[]) {
      const host = firstHeartbeat(images);

      expect(host.supportsAHarness).toBe(false);
      expect(kindsOf(host)).toEqual([]);
    }
  });

  it('serves a harness while it still reports in, and not once it is stale', () => {
    const host = firstHeartbeat(READY);

    expect(host.servesAHarnessAt(later(60 * 60_000))).toBe(true);
    expect(host.servesAHarnessAt(later(24 * 60 * 60_000))).toBe(false);
    expect(firstHeartbeat().servesAHarnessAt(FIRST_HEARTBEAT)).toBe(false);
  });

  it('becomes ready on the first later report that supports a harness', () => {
    const host = firstHeartbeat();
    kindsOf(host);

    expect(kindsOf(reportedReady(host, THROUGH_POOL, later(30_000)))).toEqual([
      'runner-host.became-ready',
    ]);
  });

  it('does not become ready again while it stays ready', () => {
    const host = firstHeartbeat(READY);
    kindsOf(host);

    expect(kindsOf(reportedReady(host, THROUGH_POOL, later(30_000)))).toEqual(
      [],
    );
  });

  it('becomes ready again once re-homed through another pool or trust', () => {
    const host = firstHeartbeat(READY);
    kindsOf(host);

    expect(kindsOf(reportedReady(host, THROUGH_TRUST, later(90_000)))).toEqual([
      'runner-host.became-ready',
    ]);
  });

  it('records each sandbox it starts to report, once', () => {
    const first = firstHeartbeat([], ['sandbox_1']);
    first.pullEvents();

    const added = reportingSandboxes(first, later(30_000), [
      'sandbox_1',
      'sandbox_2',
    ]);

    expect(added.pullEvents()).toEqual([
      new HostStartedReportingSandbox(
        HOST,
        WorkspaceId.of('ws_1'),
        SandboxId.of('sandbox_2'),
        later(30_000),
      ),
    ]);
    expect(
      kindsOf(
        reportingSandboxes(added, later(60_000), ['sandbox_1', 'sandbox_2']),
      ),
    ).toEqual([]);
  });

  it('keeps the sandboxes it reports and whether it stops, and reports a sandbox it no longer reports once', () => {
    const first = firstHeartbeat([], ['sandbox_1', 'sandbox_2']);
    first.pullEvents();

    expect(first.reportsSandbox(SandboxId.of('sandbox_1'))).toBe(true);
    expect(first.isStopping).toBe(false);

    const dropped = reportingSandboxes(
      first,
      later(30_000),
      ['sandbox_2'],
      true,
    );
    const events = dropped.pullEvents();

    expect(dropped.reportsSandbox(SandboxId.of('sandbox_1'))).toBe(false);
    expect(dropped.reportsSandbox(SandboxId.of('sandbox_2'))).toBe(true);
    expect(dropped.isStopping).toBe(true);
    expect(events).toEqual([
      new HostStoppedReportingSandbox(
        HOST,
        WorkspaceId.of('ws_1'),
        SandboxId.of('sandbox_1'),
        later(30_000),
      ),
    ]);
    expect(
      kindsOf(reportingSandboxes(dropped, later(60_000), ['sandbox_2'])),
    ).toEqual([]);
  });

  it('reports every sandbox of its old pool or trust as dropped once re-homed', () => {
    const first = firstHeartbeat([], ['sandbox_1']);

    const rehomed = reportingSandboxes(
      first,
      later(120_000),
      [],
      false,
      THROUGH_TRUST,
    );

    expect(kindsOf(rehomed)).toEqual(['runner-host.stopped-reporting-sandbox']);
  });

  it('takes no sandboxes from a report that arrives late', () => {
    const host = reportingSandboxes(
      firstHeartbeat([], ['sandbox_1']),
      later(30_000),
      ['sandbox_1'],
    );

    expect(reportingSandboxes(host, later(10_000), [])).toBe(host);
  });

  it('is not read back with its last heartbeat before its first heartbeat', () => {
    expect(() => rehydrated({ firstHeartbeatAt: later(1) })).toThrow(
      InconsistentStateError,
    );
  });

  it('is not read back online since before its first heartbeat or after its last heartbeat', () => {
    expect(() =>
      rehydrated({ onlineSince: later(-1), lastHeartbeatAt: later(60_000) }),
    ).toThrow(InconsistentStateError);
    expect(() =>
      rehydrated({
        onlineSince: later(60_001),
        lastHeartbeatAt: later(60_000),
      }),
    ).toThrow(InconsistentStateError);
    expect(
      rehydrated({ onlineSince: later(60_000), lastHeartbeatAt: later(60_000) })
        .onlineSince,
    ).toEqual(later(60_000));
  });

  it('is not read back at an impossible version', () => {
    for (const version of [-1, 1.5]) {
      expect(() => rehydrated({ version })).toThrow(InconsistentStateError);
    }
  });
});
