import {
  InboundDelivery,
  type InboundDeliveryProgress,
} from '@integrations/domain/aggregates/inbound-delivery.aggregate';
import { HookFiringId } from '@integrations/domain/value-objects/hook-firing-id.vo';
import { InboundDeliveryId } from '@integrations/domain/value-objects/inbound-delivery-id.vo';
import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import type { inboundDelivery } from '@integrations/infrastructure/persistence/drizzle/schemas/delivery.schema';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

type Row = typeof inboundDelivery.$inferSelect;

const progressOf = (row: Row): InboundDeliveryProgress => {
  const failure = row.failed;

  if (row.state === 'pending') {
    return { kind: 'pending', dueAt: row.dueAt, failure };
  }

  if (row.state === 'working') {
    if (!row.claimedAt) {
      throw new InconsistentStateError(
        'inbound delivery',
        `is worked on by no one (${row.id})`,
      );
    }

    return { kind: 'working', claimedAt: row.claimedAt, failure };
  }

  if (!row.handledAt) {
    throw new InconsistentStateError(
      'inbound delivery',
      `finished at no time (${row.id})`,
    );
  }

  if (row.state === 'failed') {
    if (failure === null) {
      throw new InconsistentStateError(
        'inbound delivery',
        `failed for no reason (${row.id})`,
      );
    }

    return { kind: 'failed', at: row.handledAt, failure };
  }

  return { kind: 'done', at: row.handledAt, failure };
};

export const toDelivery = (row: Row): InboundDelivery =>
  InboundDelivery.rehydrate({
    integration: IntegrationKey.rehydrate(row.integration),
    to:
      row.workspaceId !== null && row.teamId !== null && row.teamKey !== null
        ? {
            workspaceId: WorkspaceId.of(row.workspaceId),
            teamId: TeamId.of(row.teamId),
            teamKey: row.teamKey,
          }
        : null,
    id: InboundDeliveryId.rehydrate(row.id),
    headers: row.headers,
    body: row.body,
    causeFiringId:
      row.causeFiringId === null ? null : HookFiringId.of(row.causeFiringId),
    receivedAt: row.receivedAt,
    progress: progressOf(row),
    attempts: row.attempts,
    version: row.version,
  });
