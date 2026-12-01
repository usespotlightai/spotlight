import type {
  ChangeAtStation,
  ConfigChangeRuns,
  ConfigChangeRunsPort,
  RunStart as StationRunStart,
} from '@insights/application/ports/config-change-runs.port';
import type { RunFact } from '@insights/domain/value-objects/run-fact.vo';
import { factOfRow } from '@insights/infrastructure/persistence/drizzle/mappers/run-fact.mapper';
import { countsForItsStation } from '@insights/infrastructure/persistence/drizzle/readers/insights/run-fact.sql';
import { runFact } from '@insights/infrastructure/persistence/drizzle/schemas/insights.schema';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { firstOf } from '@shared-kernel/domain/item-at';
import { and, eq, ne, type SQL, sql } from 'drizzle-orm';

interface RunStart {
  readonly beganAt: Date;
  readonly runId: string;
}

const started = sql`(${runFact.beganAt}, ${runFact.runId} collate "C")`;

const startOf = (start: RunStart): SQL =>
  sql`(${start.beganAt.toISOString()}::timestamptz, ${start.runId} collate "C")`;

const ascending = [runFact.beganAt, sql`${runFact.runId} collate "C"`];

const descending = [
  sql`${runFact.beganAt} desc`,
  sql`${runFact.runId} collate "C" desc`,
];

const facts = (rows: (typeof runFact.$inferSelect)[]): readonly RunFact[] =>
  rows.map(factOfRow);

@Injectable()
export class DrizzleConfigChangeRuns implements ConfigChangeRunsPort {
  constructor(private readonly context: DrizzleContext) {}

  async firstAfter(start: StationRunStart): Promise<RunFact | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(runFact)
        .where(
          and(
            eq(runFact.teamId, start.teamId.value),
            eq(runFact.stationId, start.stationId.value),
            sql`${runFact.ranAConfig}`,
            sql`${started} > ${startOf({ beganAt: start.beganAt, runId: start.runId.value })}`,
          ),
        )
        .orderBy(...ascending)
        .limit(1),
    );

    return row ? factOfRow(row) : null;
  }

  async around(at: ChangeAtStation, max: number): Promise<ConfigChangeRuns> {
    const change = {
      beganAt: at.change.tookEffectAt,
      runId: at.change.firstRunId.value,
    };
    const configRuns = and(
      eq(runFact.teamId, at.teamId.value),
      eq(runFact.stationId, at.stationId.value),
      sql`${runFact.ranAConfig}`,
    );
    const next = await this.boundary(
      and(
        configRuns,
        ne(runFact.agentFingerprint, at.change.after),
        sql`${started} > ${startOf(change)}`,
      ),
      ascending,
    );
    const previous = await this.boundary(
      and(
        configRuns,
        ne(runFact.agentFingerprint, at.change.before),
        sql`${started} < ${startOf(change)}`,
      ),
      descending,
    );
    const after = await this.context.db
      .select()
      .from(runFact)
      .where(
        and(
          configRuns,
          countsForItsStation,
          eq(runFact.agentFingerprint, at.change.after),
          sql`${started} >= ${startOf(change)}`,
          next ? sql`${started} < ${startOf(next)}` : undefined,
        ),
      )
      .orderBy(...ascending)
      .limit(max);
    const before = await this.context.db
      .select()
      .from(runFact)
      .where(
        and(
          configRuns,
          countsForItsStation,
          eq(runFact.agentFingerprint, at.change.before),
          sql`${started} < ${startOf(change)}`,
          previous ? sql`${started} > ${startOf(previous)}` : undefined,
        ),
      )
      .orderBy(...descending)
      .limit(max);
    const restored = await this.context.db
      .select()
      .from(runFact)
      .where(
        and(
          configRuns,
          countsForItsStation,
          eq(runFact.agentFingerprint, at.change.after),
          sql`${started} < ${startOf(change)}`,
        ),
      )
      .orderBy(...descending)
      .limit(max);

    return {
      after: facts(after),
      before: facts(before),
      restored: facts(restored),
      superseded: next !== null,
    };
  }

  private async boundary(
    where: SQL | undefined,
    order: readonly SQL[] | readonly (SQL | typeof runFact.beganAt)[],
  ): Promise<RunStart | null> {
    return (
      firstOf(
        await this.context.db
          .select({ beganAt: runFact.beganAt, runId: runFact.runId })
          .from(runFact)
          .where(where)
          .orderBy(...order)
          .limit(1),
      ) ?? null
    );
  }
}
