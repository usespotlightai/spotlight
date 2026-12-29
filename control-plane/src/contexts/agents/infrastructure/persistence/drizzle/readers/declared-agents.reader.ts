import { agent } from '@agents/infrastructure/persistence/drizzle/schemas/agent.schema';
import type { Dependent } from '@identity/application/ports/dependents.port';
import type { TeamDependentSource } from '@identity/application/ports/team-dependents.port';
import type { WorkspaceDependentSource } from '@identity/application/ports/workspace-dependents.port';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, asc, eq } from 'drizzle-orm';

// Only the agents that Terraform manages keep their team or workspace. Those that were added in the app go with it.
@Injectable()
export class DrizzleDeclaredAgents
  implements TeamDependentSource, WorkspaceDependentSource
{
  constructor(private readonly context: DrizzleContext) {}

  async dependentsOf(id: TeamId | WorkspaceId): Promise<readonly Dependent[]> {
    const within =
      id instanceof TeamId
        ? eq(agent.teamId, id.value)
        : eq(agent.workspaceId, id.value);
    const declared = await this.context.db
      .select({ key: agent.key })
      .from(agent)
      .where(and(within, eq(agent.managedBy, 'terraform')))
      .orderBy(asc(agent.key));

    return declared.map((each) => ({ kind: 'agent', key: each.key }));
  }
}
