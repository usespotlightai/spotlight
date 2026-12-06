import type { ConfigurationAsCodePort } from '@identity/application/ports/configuration-as-code.port';
import {
  OPERATING_CLIENTS,
  NOT_CONFIGURATION_RESOURCES,
} from '@identity/domain/services/configuration-as-code';
import { configurationChange } from '@identity/infrastructure/persistence/drizzle/schemas/configuration-change.schema';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, eq, ne, notInArray, notLike } from 'drizzle-orm';

@Injectable()
export class DrizzleConfigurationAsCode implements ConfigurationAsCodePort {
  constructor(private readonly context: DrizzleContext) {}

  async appliedIn(workspaceId: WorkspaceId): Promise<boolean> {
    const rows = await this.context.db
      .select({ seq: configurationChange.seq })
      .from(configurationChange)
      .where(
        and(
          eq(configurationChange.workspaceId, workspaceId.value),
          ne(configurationChange.actor, 'spotlight'),
          notInArray(configurationChange.resource, [
            ...NOT_CONFIGURATION_RESOURCES,
          ]),
          ...OPERATING_CLIENTS.flatMap((kind) => [
            ne(configurationChange.client, kind),
            notLike(configurationChange.client, `${kind}/%`),
          ]),
        ),
      )
      .limit(1);

    return rows.length > 0;
  }
}
