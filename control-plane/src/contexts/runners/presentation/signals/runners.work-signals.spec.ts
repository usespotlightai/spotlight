import { WorkSignalMappers } from '@platform/signals/work-signal-mappers';
import { HostStartedReportingSandbox } from '@runners/domain/events/host-started-reporting-sandbox.event';
import { SandboxBecameIdle } from '@runners/domain/events/sandbox-became-idle.event';
import { SandboxDrained } from '@runners/domain/events/sandbox-drained.event';
import { SandboxLost } from '@runners/domain/events/sandbox-lost.event';
import { SandboxRequested } from '@runners/domain/events/sandbox-requested.event';
import { HostId } from '@runners/domain/value-objects/host-id.vo';
import { RUNNERS_WORK_SIGNALS } from '@runners/presentation/signals/runners.work-signals';
import {
  roomIn,
  workIn,
} from '@shared-kernel/application/ports/work-signals.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');
const SANDBOX = SandboxId.of('sandbox_1');

const topicsOf = (event: DomainEvent) => {
  const mappers = new WorkSignalMappers();
  mappers.register(RUNNERS_WORK_SIGNALS);

  return mappers.of([event], () => {
    throw new Error('a mapper failed');
  });
};

describe('RUNNERS_WORK_SIGNALS', () => {
  it.each([
    new SandboxRequested(SANDBOX, WORKSPACE),
    new HostStartedReportingSandbox(
      HostId.of('01J8ZQ4Y7N3K5V2W9X6RTBHCDE'),
      WORKSPACE,
      SANDBOX,
      new Date('2026-12-01T09:00:00.000Z'),
    ),
  ])('wakes claims for work in the workspace on $kind', (event) => {
    expect(topicsOf(event)).toEqual([workIn('ws_1')]);
  });

  it.each([
    new SandboxBecameIdle(SANDBOX, WORKSPACE),
    new SandboxDrained(SANDBOX, WORKSPACE),
    new SandboxLost(SANDBOX, WORKSPACE),
  ])('wakes claims for work and for room on $kind', (event) => {
    expect(topicsOf(event)).toEqual([workIn('ws_1'), roomIn('ws_1')]);
  });

  it('wakes only claims for room when a runner ends, since a released runner ends on every empty poll', () => {
    expect(
      topicsOf({ kind: 'runner.ended', workspaceId: WORKSPACE } as DomainEvent),
    ).toEqual([roomIn('ws_1')]);
  });
});
