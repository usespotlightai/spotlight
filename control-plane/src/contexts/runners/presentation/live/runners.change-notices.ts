import {
  type ChangeNoticeMapper,
  changedIn,
  noticing,
} from '@platform/live/change-notices';
import type { SandboxDrained } from '@runners/domain/events/sandbox-drained.event';
import type { SandboxLost } from '@runners/domain/events/sandbox-lost.event';
import type { SandboxPortsChanged } from '@runners/domain/events/sandbox-ports-changed.event';

type SandboxEvent = SandboxPortsChanged | SandboxDrained | SandboxLost;

export const RUNNERS_CHANGE_NOTICES: readonly ChangeNoticeMapper[] = [
  noticing<SandboxEvent>(
    'runners.sandbox-changed',
    ['sandbox.ports-changed', 'sandbox.drained', 'sandbox.lost'],
    (event) =>
      changedIn(event.workspaceId.value, 'sandbox', {
        sandboxId: event.sandboxId.value,
      }),
  ),
];
