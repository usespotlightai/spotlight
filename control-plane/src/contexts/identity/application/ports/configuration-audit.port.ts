import type { ConfigurationChangeDto } from '@identity/application/dto/configuration-change.dto';
import type {
  ConfigurationChange,
  ResourceType,
} from '@shared-kernel/domain/value-objects/configuration-change.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const CONFIGURATION_AUDIT = Symbol('CONFIGURATION_AUDIT');

export interface AuditPage {
  readonly before: number | null;
  readonly limit: number;
}

export interface ConfigurationAuditPort {
  record(change: ConfigurationChange): Promise<void>;

  changesIn(
    workspaceId: WorkspaceId,
    page: AuditPage,
  ): Promise<readonly ConfigurationChangeDto[]>;

  // What Spotlight did by itself, as reading an API spec again, does not count. Null where nobody changed it since changes are recorded.
  lastChangeBySomebody(
    workspaceId: WorkspaceId,
    resource: ResourceType,
    resourceId: string,
  ): Promise<ConfigurationChangeDto | null>;
}
