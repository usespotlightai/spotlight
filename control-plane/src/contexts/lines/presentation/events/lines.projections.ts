import type { AppliedCommitLedgerPort } from '@lines/application/ports/applied-commit-ledger.port';
import type { LineCreated } from '@lines/domain/events/line-created.event';
import type { LineDeleted } from '@lines/domain/events/line-deleted.event';
import type { LineUpdated } from '@lines/domain/events/line-updated.event';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import {
  type EventProjection,
  projecting,
} from '@shared-kernel/application/ports/event-projection.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';

const appliedLine = (event: DomainEvent): event is LineCreated | LineUpdated =>
  event.kind === 'line.created' || event.kind === 'line.updated';

const deletedLine = (event: DomainEvent): event is LineDeleted =>
  event.kind === 'line.deleted';

export const linesProjections = (
  ledger: AppliedCommitLedgerPort,
  clock: ClockPort,
): readonly EventProjection[] => [
  projecting('lines.record-applied-commits', appliedLine, async (event) => {
    const commit = event.change.by.actor?.commit ?? null;

    if (commit === null) {
      return;
    }

    await ledger.record({
      workspaceId: event.workspaceId,
      teamId: event.teamId,
      lineId: event.lineId,
      lineVersion: event.version,
      stationIds:
        event.kind === 'line.created'
          ? event.stations.map((each) => each.id)
          : event.stationIds,
      commit,
      appliedAt: clock.now(),
    });
  }),
  projecting(
    'lines.erase-applied-commits-of-deleted-line',
    deletedLine,
    (event) => ledger.erase({ kind: 'line', lineId: event.lineId }),
  ),
];
