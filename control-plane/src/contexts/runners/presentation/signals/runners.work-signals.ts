import {
  signalling,
  type WorkSignalMapper,
} from '@platform/signals/work-signal-mappers';
import type { HostStartedReportingSandbox } from '@runners/domain/events/host-started-reporting-sandbox.event';
import type { RunnerEnded } from '@runners/domain/events/runner-ended.event';
import type { SandboxBecameIdle } from '@runners/domain/events/sandbox-became-idle.event';
import type { SandboxDrained } from '@runners/domain/events/sandbox-drained.event';
import type { SandboxLost } from '@runners/domain/events/sandbox-lost.event';
import type { SandboxRequested } from '@runners/domain/events/sandbox-requested.event';
import {
  roomIn,
  workIn,
} from '@shared-kernel/application/ports/work-signals.port';

export const RUNNERS_WORK_SIGNALS: readonly WorkSignalMapper[] = [
  signalling<
    | SandboxRequested
    | SandboxBecameIdle
    | SandboxDrained
    | SandboxLost
    | HostStartedReportingSandbox
  >(
    'runners.sandbox-takes-work',
    [
      'sandbox.requested',
      'sandbox.became-idle',
      'sandbox.drained',
      'sandbox.lost',
      'runner-host.started-reporting-sandbox',
    ],
    (event) => workIn(event.workspaceId.value),
  ),
  signalling<RunnerEnded | SandboxBecameIdle | SandboxDrained | SandboxLost>(
    'runners.room-made',
    ['runner.ended', 'sandbox.became-idle', 'sandbox.drained', 'sandbox.lost'],
    (event) => roomIn(event.workspaceId.value),
  ),
];
