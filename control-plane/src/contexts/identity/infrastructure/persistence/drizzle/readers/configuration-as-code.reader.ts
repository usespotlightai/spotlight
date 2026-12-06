import type { ConfigurationAsCodePort } from '@identity/application/ports/configuration-as-code.port';
import { configurationChange } from '@identity/infrastructure/persistence/drizzle/schemas/configuration-change.schema';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, eq } from 'drizzle-orm';

@Injectable()
export class DrizzleConfigurationAsCode implements ConfigurationAsCodePort {
  constructor(private readonly context: DrizzleContext) {}

  async changedAsCodeIn(workspaceId: WorkspaceId): Promise<boolean> {
    const rows = await this.context.db
      .select({ seq: configurationChange.seq })
      .from(configurationChange)
      .where(
        and(
          eq(configurationChange.workspaceId, workspaceId.value),
          eq(configurationChange.asCode, true),
        ),
      )
      .limit(1);

    return rows.length > 0;
  }
}
