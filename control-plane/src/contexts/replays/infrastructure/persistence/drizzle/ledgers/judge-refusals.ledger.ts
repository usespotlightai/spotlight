import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { JudgeRefusalRepository } from '@replays/domain/repositories/judge-refusal.repository';
import type { JudgeRefusal } from '@replays/domain/value-objects/judge-refusal.vo';
import { judgeRefusal } from '@replays/infrastructure/persistence/drizzle/schemas/replays.schema';
import { firstOf } from '@shared-kernel/domain/item-at';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { eq } from 'drizzle-orm';

@Injectable()
export class DrizzleJudgeRefusals implements JudgeRefusalRepository {
  constructor(private readonly context: DrizzleContext) {}

  async ofTeam(teamId: TeamId): Promise<JudgeRefusal | null> {
    const found = firstOf(
      await this.context.db
        .select()
        .from(judgeRefusal)
        .where(eq(judgeRefusal.teamId, teamId.value)),
    );

    return found
      ? {
          teamId: TeamId.of(found.teamId),
          stamp: found.stamp,
          at: found.refusedAt,
        }
      : null;
  }

  async record(refusal: JudgeRefusal): Promise<void> {
    const columns = { stamp: refusal.stamp, refusedAt: refusal.at };

    await this.context.db
      .insert(judgeRefusal)
      .values({ teamId: refusal.teamId.value, ...columns })
      .onConflictDoUpdate({ target: judgeRefusal.teamId, set: columns });
  }

  async clearOfTeam(teamId: TeamId): Promise<void> {
    await this.context.db
      .delete(judgeRefusal)
      .where(eq(judgeRefusal.teamId, teamId.value));
  }
}
