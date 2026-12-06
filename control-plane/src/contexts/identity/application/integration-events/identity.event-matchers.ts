import { changedAsCode } from '@identity/domain/services/configuration-as-code';
import {
  CONFIGURATION_CHANGED_AS_CODE,
  type ConfigurationChangedAsCodeIntegrationEvent,
} from '@shared-kernel/application/integration-events/configuration-changed-as-code.integration-event';
import { publishingWhere } from '@shared-kernel/application/ports/integration-event-mapper.port';
import {
  changesConfiguration,
  type ConfigurationChanged,
} from '@shared-kernel/domain/events/configuration-changed';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';

const changesConfigurationAsCode = (
  event: DomainEvent,
): event is ConfigurationChanged =>
  changesConfiguration(event) && changedAsCode(event.change);

export const IDENTITY_EVENT_MATCHERS = [
  publishingWhere(
    'identity.configuration-changed-as-code',
    changesConfigurationAsCode,
    (event): ConfigurationChangedAsCodeIntegrationEvent => ({
      kind: CONFIGURATION_CHANGED_AS_CODE,
      workspaceId: event.change.by.workspaceId.value,
    }),
  ),
] as const;
