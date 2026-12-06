import type { ClientKind } from '@shared-kernel/domain/value-objects/client.vo';
import type {
  ConfigurationChange,
  ResourceType,
} from '@shared-kernel/domain/value-objects/configuration-change.vo';

export const OPERATING_CLIENTS: readonly ClientKind[] = ['web', 'cli'];

export const NOT_CONFIGURATION_RESOURCES: readonly ResourceType[] = [
  'workspace-token',
  'terraform-state',
];

export const changedAsCode = (change: ConfigurationChange): boolean =>
  change.by.actor !== null &&
  !OPERATING_CLIENTS.includes(change.by.actor.client.kind) &&
  !NOT_CONFIGURATION_RESOURCES.includes(change.resource);
