import type { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { DrizzleReplayOutcomes } from '@replays/infrastructure/persistence/drizzle/projections/replay-outcomes.projection';
import { replay } from '@replays/infrastructure/persistence/drizzle/schemas/replays.schema';
import { asc, eq } from 'drizzle-orm';

interface ReplayOutcomeFailure {
  readonly replayId: string;
  readonly error: unknown;
}

export interface RebuiltReplayOutcomes {
  readonly rebuilt: number;
  readonly failed: readonly ReplayOutcomeFailure[];
}

export class ReplayOutcomesRebuild {
  constructor(
    private readonly context: DrizzleContext,
    private readonly replays: ReplayRepository,
    private readonly outcomes: DrizzleReplayOutcomes,
  ) {}

  async teams(): Promise<readonly string[]> {
    const rows = await this.context.db
      .selectDistinct({ teamId: replay.teamId })
      .from(replay)
      .orderBy(asc(replay.teamId));

    return rows.map((each) => each.teamId);
  }

  async ofTeam(teamId: string): Promise<RebuiltReplayOutcomes> {
    const rows = await this.context.db
      .select({ id: replay.id })
      .from(replay)
      .where(eq(replay.teamId, teamId))
      .orderBy(asc(replay.id));
    const failed: ReplayOutcomeFailure[] = [];
    let rebuilt = 0;

    for (const { id } of rows) {
      try {
        if (await this.rebuilt(ReplayId.of(id))) {
          rebuilt += 1;
        }
      } catch (error) {
        failed.push({ replayId: id, error });
      }
    }

    return { rebuilt, failed };
  }

  private rebuilt(id: ReplayId): Promise<boolean> {
    return this.context.inTransaction(async () => {
      await this.context.db
        .select({ id: replay.id })
        .from(replay)
        .where(eq(replay.id, id.value))
        .for('update');

      const found = await this.replays.find(id);

      if (found) {
        await this.outcomes.put(found);
      }

      return found !== null;
    });
  }
}
