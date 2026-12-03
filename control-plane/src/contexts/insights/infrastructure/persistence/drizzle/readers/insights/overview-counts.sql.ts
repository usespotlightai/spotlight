import type { TeamInPeriod } from '@insights/application/ports/insights-reader.port';
import type {
  ConfigMarker,
  DaySpending,
} from '@insights/domain/services/daily-output';
import type { HeadlineCounts } from '@insights/domain/services/headline';
import type { OverviewCounts } from '@insights/domain/services/overview-counts';
import type { TallyCounts } from '@insights/domain/services/run-tally';
import type { LeftOutCount } from '@insights/domain/services/station-ranking';
import type { LeftOutCause } from '@insights/domain/value-objects/left-out-cause';
import type { Money } from '@insights/domain/value-objects/run-usage.vo';
import { configMarkers } from '@insights/infrastructure/persistence/drizzle/readers/insights/config-markers.sql';
import {
  sourcesIn,
  spentIn,
  spentInOrder,
  spentPriced,
} from '@insights/infrastructure/persistence/drizzle/readers/insights/cost-counts.sql';
import { pullRequestDeliveriesIn } from '@insights/infrastructure/persistence/drizzle/readers/insights/pull-request-deliveries.sql';
import {
  asUtc,
  atWithin,
  endedIn,
  factsInPeriod,
  isCurrent,
  msOf,
  onTeam,
  ran,
  type SpendRow,
  spendOf,
} from '@insights/infrastructure/persistence/drizzle/readers/insights/run-fact.sql';
import {
  failingIn,
  stationCountsIn,
  teamCountsIn,
} from '@insights/infrastructure/persistence/drizzle/readers/insights/station-counts.sql';
import { teamActivity } from '@insights/infrastructure/persistence/drizzle/readers/insights/team-scope.sql';
import {
  runFact,
  taskAction,
} from '@insights/infrastructure/persistence/drizzle/schemas/insights.schema';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { sql } from 'drizzle-orm';

interface TasksRow extends Record<string, unknown> {
  readonly is_current: boolean;
  readonly tasks: number;
}

interface ActionsRow extends Record<string, unknown> {
  readonly is_current: boolean;
  readonly actions: number;
}

interface LeftOutRow extends Record<string, unknown> {
  readonly cause: LeftOutCause;
  readonly runs: number;
}

interface SpendingRow extends SpendRow, Record<string, unknown> {
  readonly is_current: boolean;
  readonly day: string | null;
  readonly all_days: number;
}

interface Spending {
  readonly spend: Money | null;
  readonly unpriced: number;
  readonly mixedCurrencies: boolean;
}

interface PersonRow extends Record<string, unknown> {
  readonly person: string;
  readonly is_current: boolean;
}

interface MarkerRow extends Record<string, unknown> {
  readonly line_id: string;
  readonly station_id: string;
  readonly fingerprint: string;
  readonly previous_fingerprint: string;
  readonly began_ms: number;
  readonly run_id: string;
}

const tasksIn = async (
  db: DrizzleDatabase,
  team: TeamInPeriod,
): Promise<readonly TasksRow[]> => {
  const result = await db.execute<TasksRow>(sql`
    select
      ${isCurrent} as is_current,
      count(distinct ${runFact.taskId})::int as tasks
    from ${factsInPeriod(team)}
    where ${ran}
    group by ${isCurrent}
  `);

  return result.rows;
};

const actionsIn = async (
  db: DrizzleDatabase,
  team: TeamInPeriod,
): Promise<readonly ActionsRow[]> => {
  const { current, previous } = team.period;
  const at = sql`(act.value->>'at')::timestamptz`;
  const result = await db.execute<ActionsRow>(sql`
    with worked as (
      select distinct ${runFact.taskId} as task_id, ${isCurrent} as is_current
      from ${factsInPeriod(team)}
      where ${ran}
    )
    select worked.is_current, count(*)::int as actions
    from worked
    join ${taskAction}
      on ${taskAction.taskId} = worked.task_id
      and ${taskAction.workspaceId} = ${team.workspaceId.value}
    cross join lateral jsonb_array_elements(${taskAction.actions}) as act(value)
    where ${at} >= case when worked.is_current then ${asUtc(current.from)} else ${asUtc(previous.from)} end
      and ${at} < case when worked.is_current then ${asUtc(current.to)} else ${asUtc(previous.to)} end
    group by worked.is_current
  `);

  return result.rows;
};

const leftOutIn = async (
  db: DrizzleDatabase,
  team: TeamInPeriod,
): Promise<readonly LeftOutCount[]> => {
  const { current } = team.period;
  const result = await db.execute<LeftOutRow>(sql`
    select ${runFact.leftOut} as cause, count(*)::int as runs
    from ${runFact}
    where ${onTeam(team)}
      and ${endedIn(current.from, current.to)}
      and ${runFact.leftOut} is not null
    group by ${runFact.leftOut}
  `);

  return result.rows.map((row) => ({ cause: row.cause, runs: row.runs }));
};

const spendingOf = (row: SpendingRow | undefined): Spending => ({
  spend: row ? spendOf(row) : null,
  unpriced: row?.unpriced ?? 0,
  mixedCurrencies: (row?.currencies ?? 0) > 1,
});

const spendingIn = async (
  db: DrizzleDatabase,
  team: TeamInPeriod,
): Promise<readonly SpendingRow[]> => {
  const { current, previous } = team.period;
  const result = await db.execute<SpendingRow>(sql`
    select
      spent.is_current,
      spent.day,
      grouping(spent.day)::int as all_days,
      sum(spent.cost::float8 order by ${spentInOrder}) filter (where ${spentPriced}) as amount,
      min(spent.currency) filter (where ${spentPriced}) as currency,
      count(distinct spent.currency) filter (where ${spentPriced})::int as currencies,
      count(*) filter (where not (${spentPriced}))::int as unpriced
    from (
      select
        spent.*,
        spent.ended_at >= ${asUtc(current.from)} as is_current,
        to_char(spent.ended_at at time zone 'UTC', 'YYYY-MM-DD') as day
      from (${spentIn(team, { from: previous.from, to: current.to })}) as spent
    ) as spent
    group by grouping sets ((spent.is_current), (spent.is_current, spent.day))
    having spent.is_current or grouping(spent.day) = 1
  `);

  return result.rows;
};

const peopleIn = async (
  db: DrizzleDatabase,
  team: TeamInPeriod,
): Promise<readonly PersonRow[]> => {
  const { current, previous } = team.period;
  const result = await db.execute<PersonRow>(sql`
    select distinct activity.person, activity.at >= ${asUtc(current.from)} as is_current
    from ${teamActivity(team)}
    where ${atWithin(sql`activity.at`, { from: previous.from, to: current.to })}
  `);

  return result.rows;
};

const markersIn = async (
  db: DrizzleDatabase,
  team: TeamInPeriod,
): Promise<readonly ConfigMarker[]> => {
  const result = await db.execute<MarkerRow>(sql`
    select
      markers.line_id,
      markers.station_id,
      markers.fingerprint,
      markers.previous_fingerprint,
      ${msOf(sql`markers.began_at`)} as began_ms,
      markers.run_id
    from (${configMarkers(team, team.period.current)}) as markers
    order by markers.began_at, markers.run_id collate "C"
  `);

  return result.rows.map((row) => ({
    lineId: row.line_id,
    stationId: row.station_id,
    fingerprint: row.fingerprint,
    previousFingerprint: row.previous_fingerprint,
    firstRunAt: new Date(row.began_ms),
    runId: row.run_id,
  }));
};

const headlineCountsFrom = (
  tally: TallyCounts,
  spending: Spending,
  tasks: TasksRow | undefined,
  actions: ActionsRow | undefined,
  people: readonly string[],
): HeadlineCounts => ({
  runs: tally.runs,
  tasks: tasks?.tasks ?? 0,
  ...spending,
  actions: actions?.actions ?? 0,
  people: [...people].sort(),
});

export const overviewCountsIn = async (
  db: DrizzleDatabase,
  team: TeamInPeriod,
): Promise<OverviewCounts> => {
  const every = await teamCountsIn(db, team);
  const stations = await stationCountsIn(db, team);
  const leftOut = await leftOutIn(db, team);
  const tasks = await tasksIn(db, team);
  const actions = await actionsIn(db, team);
  const people = await peopleIn(db, team);
  const deliveries = await pullRequestDeliveriesIn(db, team);
  const markers = await markersIn(db, team);
  const failingBefore = await failingIn(db, team, team.period.previous);
  const spending = await spendingIn(db, team);
  const sources = await sourcesIn(db, team);
  const spentOn = new Map(
    spending.flatMap((row) =>
      row.all_days === 0 && row.day !== null ? [[row.day, row] as const] : [],
    ),
  );
  const headlineOf = (current: boolean, tally: TallyCounts) =>
    headlineCountsFrom(
      tally,
      spendingOf(
        spending.find(
          (each) => each.all_days === 1 && each.is_current === current,
        ),
      ),
      tasks.find((each) => each.is_current === current),
      actions.find((each) => each.is_current === current),
      people
        .filter((each) => each.is_current === current)
        .map((each) => each.person),
    );
  const days = [...new Set([...every.byDay.keys(), ...spentOn.keys()])].sort();

  return {
    current: headlineOf(true, every.current),
    previous: headlineOf(false, every.previous),
    deliveries,
    spending: new Map(
      days.flatMap((day): [string, DaySpending][] => {
        const runs = every.byDay.get(day)?.runs ?? 0;
        const spent = spentOn.get(day);

        return runs > 0 || spent ? [[day, { runs, ...spendingOf(spent) }]] : [];
      }),
    ),
    sources,
    markers,
    stations,
    failingBefore,
    leftOut,
  };
};
