import type {
  ListedRun,
  RunListing,
  RunsListed,
  TeamWindow,
} from '@insights/application/ports/insights-reader.port';
import type {
  Narrowing,
  RunFilter,
} from '@insights/domain/services/run-filter';
import type { Window } from '@insights/domain/value-objects/insights-period.vo';
import type { RunHumanAction } from '@insights/domain/value-objects/person-action.vo';
import type { RunEnding } from '@insights/domain/value-objects/run-ending';
import { usageOf } from '@insights/infrastructure/persistence/drizzle/mappers/run-parts.mapper';
import { questionReachedPeopleAt } from '@insights/infrastructure/persistence/drizzle/readers/insights/inbox.sql';
import {
  atWithin,
  failed,
  withResolution,
} from '@insights/infrastructure/persistence/drizzle/readers/insights/run-fact.sql';
import {
  runFact,
  taskAction,
} from '@insights/infrastructure/persistence/drizzle/schemas/insights.schema';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { storableJson } from '@platform/persistence/storable';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { repositoryNameKey } from '@shared-kernel/domain/services/repository-names';
import {
  and,
  count,
  eq,
  getTableColumns,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  type SQL,
  type SQLWrapper,
  sql,
} from 'drizzle-orm';

const inWindow = (window: TeamWindow): SQL | undefined =>
  and(
    eq(runFact.workspaceId, window.workspaceId.value),
    eq(runFact.teamId, window.teamId.value),
    gte(runFact.endedAt, window.from),
    lt(runFact.endedAt, window.to),
  );

const endedWithin = (window: Window | null): SQL | undefined =>
  window === null
    ? undefined
    : and(gte(runFact.endedAt, window.from), lt(runFact.endedAt, window.to));

const modelWhere = (model: Narrowing): SQL | undefined => {
  if (model.kind === 'any') {
    return undefined;
  }

  return model.kind === 'none'
    ? isNull(runFact.model)
    : eq(runFact.model, model.value);
};

const repositoryWhere = (repository: Narrowing): SQL | undefined => {
  if (repository.kind === 'any') {
    return undefined;
  }

  return repository.kind === 'none'
    ? sql`jsonb_array_length(${runFact.repositories}) = 0`
    : sql`exists (select 1 from jsonb_array_elements_text(${runFact.repositories}) as repository(name) where lower(repository.name) = ${repositoryNameKey(repository.value)})`;
};

const containing = (column: SQLWrapper, value: unknown): SQL =>
  sql`${column} @> ${storableJson(value)}::jsonb`;

const dismissedServerOf = (server: Narrowing): { server?: string | null } => {
  if (server.kind === 'any') {
    return {};
  }

  return { server: server.kind === 'none' ? null : server.value };
};

const dismissalWhere = (filter: RunFilter): SQL | undefined =>
  filter.dismissedTool === null && filter.dismissedServer.kind === 'any'
    ? undefined
    : containing(runFact.dismissals, [
        {
          ...(filter.dismissedTool === null
            ? {}
            : { tool: filter.dismissedTool }),
          ...dismissedServerOf(filter.dismissedServer),
        },
      ]);

const toolsWhere = (filter: RunFilter): (SQL | undefined)[] => {
  const narrowed = [
    filter.skillEnabled === null
      ? undefined
      : containing(runFact.skills, [filter.skillEnabled]),
    filter.skillUsed === null
      ? undefined
      : containing(sql`${runFact.tools}->'skillsRead'`, [filter.skillUsed]),
    filter.server === null
      ? undefined
      : containing(sql`${runFact.tools}->'servers'`, [
          { server: filter.server },
        ]),
    filter.serverFailed === null
      ? undefined
      : sql`exists (select 1 from jsonb_array_elements(${runFact.tools}->'servers') as called where called->>'server' = ${filter.serverFailed} and (called->>'failed')::int > 0)`,
    filter.failedAfter === null
      ? undefined
      : and(
          eq(runFact.ending, 'failed'),
          containing(sql`${runFact.tools}->'servers'`, [
            { server: filter.failedAfter, lastCallFailed: true },
          ]),
        ),
    dismissalWhere(filter),
  ].filter((each) => each !== undefined);

  return [
    endedWithin(filter.week),
    ...narrowed,
    narrowed.length > 0 ? sql`${runFact.ran}` : undefined,
  ];
};

// Failed also lists a run that timed out and then ended exhausted or cancelled, so that one is listed under both. Unlike a station's numbers, no outcome leaves out the runs that ended outside their station's work.
const outcomeWhere = (outcome: RunEnding | null): SQL | undefined => {
  if (outcome === null) {
    return undefined;
  }

  return outcome === 'failed' ? failed : eq(runFact.ending, outcome);
};

const humanActionWhere = (action: RunHumanAction | null): SQL | undefined => {
  if (action === null) {
    return undefined;
  }

  return action === 'answered'
    ? and(isNull(runFact.decidingAction), isNotNull(runFact.answeredAt))
    : sql`${runFact.decidingAction}::text = ${action}`;
};

const askedWithin = (window: TeamWindow, asked: Window | null) =>
  asked === null
    ? undefined
    : inArray(
        runFact.taskId,
        sql`(select ${taskAction.taskId} from ${taskAction} where ${taskAction.workspaceId} = ${window.workspaceId.value} and exists (select 1 from jsonb_array_elements(${taskAction.asks}) as ask(value) where ${atWithin(questionReachedPeopleAt(sql`ask.value`), asked)}))`,
      );

const filtered = (window: TeamWindow, filter: RunFilter): SQL | undefined =>
  and(
    inWindow(window),
    filter.lineId === null ? undefined : eq(runFact.lineId, filter.lineId),
    filter.stationId === null
      ? undefined
      : eq(runFact.stationId, filter.stationId),
    outcomeWhere(filter.outcome),
    filter.harness === null ? undefined : eq(runFact.harness, filter.harness),
    modelWhere(filter.model),
    repositoryWhere(filter.repository),
    filter.fingerprint === null
      ? undefined
      : eq(runFact.fingerprint, filter.fingerprint),
    filter.taskIds === null
      ? undefined
      : filter.taskIds.length === 0
        ? sql`false`
        : inArray(runFact.taskId, [...filter.taskIds]),
    endedWithin(filter.day),
    ...toolsWhere(filter),
    humanActionWhere(filter.humanAction),
    filter.resolution === null ? undefined : withResolution(filter.resolution),
    filter.personId === null
      ? undefined
      : eq(runFact.openedById, filter.personId),
    filter.pullRequestState === null
      ? undefined
      : sql`${runFact.pullRequestState}::text = ${filter.pullRequestState}`,
    askedWithin(window, filter.askedWithin),
  );

type FactRow = typeof runFact.$inferSelect;

const listedOf = (row: FactRow): ListedRun => ({
  runId: row.runId,
  taskId: row.taskId,
  lineId: row.lineId,
  stationId: row.stationId,
  fingerprint: row.fingerprint,
  harness: row.harness,
  model: row.model,
  effort: row.effort,
  profileKey: row.profileKey,
  repositories: row.repositories,
  openedBy: row.openedById,
  queuedAt: row.queuedAt,
  startedAt: row.startedAt,
  endedAt: row.endedAt,
  queuedMs: row.queuedMs,
  runningMs: row.runningMs,
  ms: row.usageRecorded ? row.ms : null,
  cost: usageOf(row, 'run fact')?.spend ?? null,
  tokens: row.usageRecorded
    ? {
        input: row.inputTokens,
        output: row.outputTokens,
        cacheRead: row.cacheReadTokens,
        cacheWrite: row.cacheWriteTokens,
      }
    : null,
  errors: row.usageRecorded ? row.errors : null,
  ending: row.ending,
  failure: row.failure,
  checks: row.checks,
  passed:
    nonEmpty(row.passedTo) && row.passedAt
      ? { to: row.passedTo, at: row.passedAt }
      : null,
  pullRequestState: row.pullRequestState,
});

export const runPageIn = async (
  db: DrizzleDatabase,
  listing: RunListing,
): Promise<RunsListed> => {
  const where = filtered(listing.window, listing.filter);
  const counted = firstOf(
    await db.select({ total: count() }).from(runFact).where(where),
  );
  const rows = await db
    .select(getTableColumns(runFact))
    .from(runFact)
    .where(where)
    .orderBy(sql`${runFact.endedAt} desc, ${runFact.runId} collate "C" desc`)
    .offset(listing.offset)
    .limit(listing.limit);

  return { total: counted?.total ?? 0, runs: rows.map(listedOf) };
};

export const runsPerTaskIn = async (
  db: DrizzleDatabase,
  window: TeamWindow,
  taskIds: readonly string[],
): Promise<ReadonlyMap<string, number>> => {
  if (taskIds.length === 0) {
    return new Map();
  }

  const rows = await db
    .select({ taskId: runFact.taskId, runs: count() })
    .from(runFact)
    .where(and(inWindow(window), inArray(runFact.taskId, [...taskIds])))
    .groupBy(runFact.taskId);

  return new Map(rows.map((row) => [row.taskId, row.runs]));
};
