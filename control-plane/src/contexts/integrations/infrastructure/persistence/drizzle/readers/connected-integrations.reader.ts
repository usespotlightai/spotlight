import type {
  ConnectedIntegration,
  ConnectedIntegrationsPort,
} from '@integrations/application/ports/connected-integrations.port';
import { ConnectionOwner } from '@integrations/domain/value-objects/connection-owner.vo';
import { agreedIn } from '@integrations/infrastructure/persistence/drizzle/agreed-columns';
import { integrationConnection } from '@integrations/infrastructure/persistence/drizzle/schemas/integration.schema';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { and, asc, eq } from 'drizzle-orm';

@Injectable()
export class DrizzleConnectedIntegrations implements ConnectedIntegrationsPort {
  constructor(private readonly context: DrizzleContext) {}

  async ofTeam(teamId: TeamId): Promise<readonly ConnectedIntegration[]> {
    const rows = await this.context.db
      .select({
        integration: integrationConnection.integration,
        linkedAccount: integrationConnection.linkedAccount,
        client: integrationConnection.clientId,
        refreshFailedAt: integrationConnection.refreshFailedAt,
        agreedOrigins: integrationConnection.agreedOrigins,
        agreedTokenUrl: integrationConnection.agreedTokenUrl,
      })
      .from(integrationConnection)
      .where(
        and(
          eq(integrationConnection.teamId, teamId.value),
          eq(integrationConnection.owner, ConnectionOwner.team().key),
        ),
      )
      .orderBy(asc(integrationConnection.integration));

    return rows.map(({ agreedOrigins, agreedTokenUrl, ...row }) => ({
      ...row,
      agreed: agreedIn({ agreedOrigins, agreedTokenUrl }),
    }));
  }
}
