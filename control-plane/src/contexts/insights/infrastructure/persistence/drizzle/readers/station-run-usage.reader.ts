import type {
  LatestRunsRead,
  RunsAfterRead,
  StationRunsKept,
  StationRunsPlace,
  StationRunUsage,
  StationRunUsagePort,
} from '@insights/application/ports/station-run-usage.port';
import { BASELINE_RUNS } from '@insights/domain/services/change-outcome-verdicts';
import type { RunFact } from '@insights/domain/value-objects/run-fact.vo';
import {
  factOfRow,
  type RunFactRow,
} from '@insights/infrastructure/persistence/drizzle/mappers/run-fact.mapper';
import {
  countsForItsStation,
  pricedRun,
} from '@insights/infrastructure/persistence/drizzle/readers/insights/run-fact.sql';
import { runFact } from '@insights/infrastructure/persistence/drizzle/schemas/insights.schema';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { itemAt } from '@shared-kernel/domain/item-at';
import { and, eq, gt, isNotNull, lt, ne, or, type SQL, sql } from 'drizzle-orm';

const PAGE_ROWS = 200;

const MAX_PAGES = 5;

const usageOf = (
  row: RunFactRow,
  kept: StationRunsKept,
): StationRunUsage | null => {
  const fact: RunFact = factOfRow(row);
  const label = fact.humanLabel;

  if (!label && !KEPT[kept].unlabelled(fact)) {
    return null;
  }

  const tokens = fact.usage?.tokens;
  const contextTokens = fact.usage?.contextTokens ?? null;
  const contextWindow = fact.usage?.contextWindow ?? null;

  return {
    runId: fact.runId.value,
    taskId: fact.taskId.value,
    beganAt: fact.end.beganAt,
    accepted: label?.passes ?? false,
    cost: fact.usage?.spend ?? null,
    tokens: {
      input: tokens?.input ?? null,
      output: tokens?.output ?? null,
      cacheRead: tokens?.cacheRead ?? null,
      cacheWrite: tokens?.cacheWrite ?? null,
    },
    context:
      contextTokens !== null && contextWindow !== null && contextWindow > 0
        ? {
            tokens: contextTokens,
            window: contextWindow,
            overflowed: fact.usage?.contextOverflowed ?? false,
          }
        : null,
    model: fact.end.agentConfig.model,
    effort: fact.end.agentConfig.effort,
    agentFingerprint: fact.end.agentFingerprint,
    skills: fact.end.agentConfig.skills,
    skillsRead:
      row.usageRecorded && row.tools ? [...row.tools.skillsRead] : null,
    memories: {
      briefed: [...fact.memories.briefed],
      duringRun: [...fact.memories.duringRun],
    },
  };
};

interface Kept {
  readonly where: SQL;
  readonly kept: (usage: StationRunUsage) => boolean;
  // Most detectors judge a station on runs a person labelled. A run that overflowed its context window is evidence of context pressure whether or not anyone labelled it, so context reads keep it too.
  readonly unlabelled: (fact: RunFact) => boolean;
}

const LABELLED_ONLY = (): boolean => false;

const KEPT: Readonly<Record<StationRunsKept, Kept>> = {
  any: {
    where: sql`true`,
    kept: () => true,
    unlabelled: LABELLED_ONLY,
  },
  priced: {
    where: sql`${runFact.usageRecorded} and ${pricedRun}`,
    kept: (usage) => usage.cost !== null,
    unlabelled: LABELLED_ONLY,
  },
  'reads-known': {
    where: sql`${runFact.usageRecorded} and ${runFact.tools} is not null`,
    kept: (usage) => usage.skillsRead !== null,
    unlabelled: LABELLED_ONLY,
  },
  'context-known': {
    where: sql`${runFact.usageRecorded} and ${runFact.contextTokens} is not null and ${runFact.contextWindow} > 0`,
    kept: (usage) => usage.context !== null,
    unlabelled: (fact) => fact.usage?.contextOverflowed ?? false,
  },
};

type Order = 'newest' | 'oldest';

interface RunStart {
  readonly beganAt: Date;
  readonly runId: string;
}

const pastOf = (row: RunStart, order: Order): SQL | undefined =>
  order === 'newest'
    ? or(
        lt(runFact.beganAt, row.beganAt),
        and(
          eq(runFact.beganAt, row.beganAt),
          sql`${runFact.runId} collate "C" < ${row.runId} collate "C"`,
        ),
      )
    : or(
        gt(runFact.beganAt, row.beganAt),
        and(
          eq(runFact.beganAt, row.beganAt),
          sql`${runFact.runId} collate "C" > ${row.runId} collate "C"`,
        ),
      );

const orderOf = (order: Order): SQL[] =>
  order === 'newest'
    ? [sql`${runFact.beganAt} desc`, sql`${runFact.runId} collate "C" desc`]
    : [sql`${runFact.beganAt} asc`, sql`${runFact.runId} collate "C" asc`];

interface Paged {
  readonly place: StationRunsPlace;
  readonly count: number;
  readonly order: Order;
  readonly kept: StationRunsKept;
  readonly where: SQL | undefined;
}

@Injectable()
export class DrizzleStationRunUsage implements StationRunUsagePort {
  readonly baselineRuns = BASELINE_RUNS;

  constructor(private readonly context: DrizzleContext) {}

  async latest(
    place: StationRunsPlace,
    read: LatestRunsRead,
  ): Promise<readonly StationRunUsage[]> {
    return (
      await this.paged({
        place,
        count: read.count,
        order: 'newest',
        kept: read.kept,
        where: undefined,
      })
    ).reverse();
  }

  firstAfter(
    place: StationRunsPlace,
    read: RunsAfterRead,
  ): Promise<readonly StationRunUsage[]> {
    return this.paged({
      place,
      count: read.count,
      order: 'oldest',
      kept: read.kept,
      where: and(
        gt(runFact.beganAt, read.after),
        read.otherThan === null
          ? undefined
          : and(
              isNotNull(runFact.agentFingerprint),
              ne(runFact.agentFingerprint, read.otherThan),
            ),
      ),
    });
  }

  private async paged(read: Paged): Promise<StationRunUsage[]> {
    const found: StationRunUsage[] = [];
    let past: RunStart | null = null;

    for (let page = 0; page < MAX_PAGES && found.length < read.count; page++) {
      const rows: RunFactRow[] = await this.context.db
        .select()
        .from(runFact)
        .where(
          and(
            eq(runFact.workspaceId, read.place.workspaceId),
            eq(runFact.teamId, read.place.teamId),
            eq(runFact.stationId, read.place.stationId),
            countsForItsStation,
            KEPT[read.kept].where,
            read.where,
            past ? pastOf(past, read.order) : undefined,
          ),
        )
        .orderBy(...orderOf(read.order))
        .limit(PAGE_ROWS);

      for (const row of rows) {
        const usage = usageOf(row, read.kept);

        if (usage && KEPT[read.kept].kept(usage) && found.length < read.count) {
          found.push(usage);
        }
      }

      const last = itemAt(rows, rows.length - 1);

      if (!last || rows.length < PAGE_ROWS) {
        break;
      }

      past = { beganAt: last.beganAt, runId: last.runId };
    }

    return found;
  }
}
