import { teamJudge } from '@configuration/infrastructure/persistence/drizzle/schemas/configuration.schema';
import type { Dependent } from '@identity/application/ports/dependents.port';
import type { TeamDependentSource } from '@identity/application/ports/team-dependents.port';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { eq } from 'drizzle-orm';

@Injectable()
export class DrizzleTeamJudgeDependents implements TeamDependentSource {
  constructor(private readonly context: DrizzleContext) {}

  async dependentsOf(teamId: TeamId): Promise<readonly Dependent[]> {
    return (
      await this.context.db
        .select({ id: teamJudge.id })
        .from(teamJudge)
        .where(eq(teamJudge.teamId, teamId.value))
    ).map(() => ({ kind: 'team-judge', key: null }));
  }
}
