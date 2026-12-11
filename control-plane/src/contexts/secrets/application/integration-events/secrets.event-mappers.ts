import type { SecretCreated } from '@secrets/domain/events/secret-created.event';
import type { SecretDeleted } from '@secrets/domain/events/secret-deleted.event';
import type { SecretUpdated } from '@secrets/domain/events/secret-updated.event';
import {
  SECRET_CHANGED,
  type SecretChangedIntegrationEvent,
} from '@shared-kernel/application/integration-events/secret-changed.integration-event';
import {
  type IntegrationEventMapper,
  mapping,
} from '@shared-kernel/application/ports/integration-event-mapper.port';

type SecretChange = SecretCreated | SecretUpdated | SecretDeleted;

const changed =
  (
    action: SecretChangedIntegrationEvent['action'],
  ): ((event: SecretChange) => SecretChangedIntegrationEvent) =>
  (event) => ({
    kind: SECRET_CHANGED,
    workspaceId: event.workspaceId.value,
    name: event.secretName.value,
    action,
  });

export const SECRETS_EVENT_MAPPERS: readonly IntegrationEventMapper[] = [
  mapping<SecretCreated>('secret.created', changed('created')),
  mapping<SecretUpdated>('secret.updated', changed('updated')),
  mapping<SecretDeleted>('secret.deleted', changed('deleted')),
];
