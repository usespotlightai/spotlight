import { TeamJudge } from '@configuration/domain/aggregates/team-judge.aggregate';
import { TeamJudgeAlreadyExistsError } from '@configuration/domain/exceptions/team-judge-already-exists.error';
import { TeamJudgeVersionConflictError } from '@configuration/domain/exceptions/team-judge-version-conflict.error';
import type { TeamJudgeRepository } from '@configuration/domain/repositories/team-judge.repository';
import { JudgeChoice } from '@configuration/domain/value-objects/judge-choice.vo';
import { TeamJudgeId } from '@configuration/domain/value-objects/team-judge-id.vo';
import { teamJudge } from '@configuration/infrastructure/persistence/drizzle/schemas/configuration.schema';
import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  codeOf,
  UNIQUE_VIOLATION,
} from '@platform/persistence/drizzle/violations';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { Effort } from '@shared-kernel/domain/value-objects/effort.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { HarnessModel } from '@shared-kernel/domain/value-objects/harness-model.vo';
import { ProfileKey } from '@shared-kernel/domain/value-objects/profile-key.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { and, eq, type SQL } from 'drizzle-orm';

type Row = typeof teamJudge.$inferSelect;

const rehydrated = (row: Row): TeamJudge =>
  TeamJudge.rehydrate({
    id: TeamJudgeId.of(row.id),
    teamId: TeamId.of(row.teamId),
    choice: JudgeChoice.of({
      harness: HarnessId.of(row.harness),
      profile: ProfileKey.of(row.profile),
      model: HarnessModel.of(row.model),
      effort: Effort.of(row.effort),
    }),
    version: row.version,
  });

const columnsOf = (judge: TeamJudge) => ({
  harness: judge.choice.harness.value,
  profile: judge.choice.profile.value,
  model: judge.choice.model.value,
  effort: judge.choice.effort.value,
});

const inPlace = (judge: TeamJudge) =>
  and(eq(teamJudge.id, judge.id.value), eq(teamJudge.version, judge.version));

@Injectable()
export class DrizzleTeamJudges implements TeamJudgeRepository {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
  ) {}

  withId(id: TeamJudgeId): Promise<TeamJudge | null> {
    return this.one(eq(teamJudge.id, id.value));
  }

  ofTeam(teamId: TeamId): Promise<TeamJudge | null> {
    return this.one(eq(teamJudge.teamId, teamId.value));
  }

  async save(judge: TeamJudge): Promise<void> {
    await this.context.inTransaction(async () => {
      await this.stored(judge);
      await this.events.dispatch(judge.pullEvents());
    });
  }

  private async one(where: SQL): Promise<TeamJudge | null> {
    const found = firstOf(
      await this.context.db.select().from(teamJudge).where(where).limit(1),
    );

    return found ? rehydrated(found) : null;
  }

  private async stored(judge: TeamJudge): Promise<void> {
    if (judge.isNew) {
      try {
        await this.context.db.insert(teamJudge).values({
          id: judge.id.value,
          teamId: judge.teamId.value,
          ...columnsOf(judge),
        });
      } catch (error) {
        if (codeOf(error) === UNIQUE_VIOLATION) {
          throw new TeamJudgeAlreadyExistsError();
        }

        throw error;
      }

      return;
    }

    const touched = judge.isDeleted
      ? await this.context.db
          .delete(teamJudge)
          .where(inPlace(judge))
          .returning({ id: teamJudge.id })
      : await this.context.db
          .update(teamJudge)
          .set({ ...columnsOf(judge), version: judge.version + 1 })
          .where(inPlace(judge))
          .returning({ id: teamJudge.id });

    if (touched.length === 0) {
      throw new TeamJudgeVersionConflictError();
    }
  }
}
