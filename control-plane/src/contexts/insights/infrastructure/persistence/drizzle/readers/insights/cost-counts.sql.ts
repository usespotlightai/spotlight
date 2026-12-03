import type { TeamInPeriod } from '@insights/application/ports/insights-reader.port';
import {
  type CacheTotals,
  type CostCounts,
  type CostCountsInPeriod,
  type CostLinkCount,
  type CostPlace,
  type CostShareCount,
  type SourceSpendCount,
} from '@insights/domain/services/cost-breakdown';
import type { Window } from '@insights/domain/value-objects/insights-period.vo';
import {
  AGENT_CHAT_SOURCE,
  TASK_RUN_SOURCE,
} from '@insights/domain/value-objects/spend-purpose';
import {
  asUtc,
  endedIn,
  inEndOrder,
  iso,
  type MeteredSpendRow,
  meteredSpendOf,
  onTeam,
  ran,
  runCost,
  runCostOf,
  spendOf,
} from '@insights/infrastructure/persistence/drizzle/readers/insights/run-fact.sql';
import {
  chatRunSpend,
  runFact,
  teamRunSpend,
} from '@insights/infrastructure/persistence/drizzle/schemas/insights.schema';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { type SQL, sql } from 'drizzle-orm';

interface SpendingRow extends MeteredSpendRow, Record<string, unknown> {
  readonly is_current: boolean;
}

interface ShareRow extends Record<string, unknown> {
  readonly part: CostShareCount['part'];
  readonly key: string | null;
  readonly amount: number;
  readonly runs: number;
  readonly station_runs: number;
  readonly first: [number, number];
}

interface SourceRow extends Record<string, unknown> {
  readonly source: string;
  readonly amount: number;
  readonly runs: number;
}

interface LinkRow extends Record<string, unknown> {
  readonly source_kind: CostLinkCount['source']['kind'];
  readonly source_key: string | null;
  readonly target_kind: CostLinkCount['target']['kind'];
  readonly target_key: string | null;
  readonly amount: number;
  readonly first: [number, number];
}

interface CacheRow extends Record<string, unknown> {
  readonly station_id: string | null;
  readonly all_stations: number;
  readonly first: number;
  readonly known: number;
  readonly input: number | null;
  readonly cache_read: number | null;
  readonly cache_write: number | null;
}

const runsIn = (team: TeamInPeriod, window: Window, matching: SQL): SQL => sql`
  select
    ${runFact}.*,
    row_number() over (order by ${inEndOrder}) as place
  from ${runFact}
  where ${onTeam(team)} and ${endedIn(window.from, window.to)} and ${matching}`;

/** Everything the team's runs spent: its stations', its Agent chats' (at no station) and its other runs' (at no station, no harness and no repository). */
export const spentIn = (team: TeamInPeriod, window: Window): SQL => sql`
  select
    ${runFact.runId} as run_id,
    ${runFact.endedAt} as ended_at,
    ${TASK_RUN_SOURCE}::text as source,
    ${runFact.harness} as harness,
    ${runFact.model} as model,
    ${runFact.stationId} as station_id,
    ${runFact.repositories} as repositories,
    ${runCost} as cost,
    ${runFact.harnessCurrency} as currency,
    ${runFact.harnessCost} as harness_cost,
    ${runFact.meteredCalls} as metered_calls,
    ${runFact.meteredCost} as metered_cost
  from ${runFact}
  where ${onTeam(team)} and ${endedIn(window.from, window.to)} and ${ran}
  union all
  select
    ${chatRunSpend.runId},
    ${chatRunSpend.spentAt},
    ${AGENT_CHAT_SOURCE}::text,
    ${chatRunSpend.harness},
    ${chatRunSpend.model},
    null,
    ${chatRunSpend.repositories},
    ${runCostOf(chatRunSpend)},
    ${chatRunSpend.harnessCurrency},
    ${chatRunSpend.harnessCost},
    ${chatRunSpend.meteredCalls},
    ${chatRunSpend.meteredCost}
  from ${chatRunSpend}
  where ${chatRunSpend.workspaceId} = ${team.workspaceId.value}
    and ${chatRunSpend.teamId} = ${team.teamId.value}
    and ${chatRunSpend.spentAt} >= ${iso(window.from)}::timestamptz
    and ${chatRunSpend.spentAt} < ${iso(window.to)}::timestamptz
  union all
  select
    ${teamRunSpend.runId},
    ${teamRunSpend.spentAt},
    ${teamRunSpend.source},
    null,
    null,
    null,
    '[]'::jsonb,
    ${runCostOf(teamRunSpend)},
    ${teamRunSpend.harnessCurrency},
    ${teamRunSpend.harnessCost},
    ${teamRunSpend.meteredCalls},
    ${teamRunSpend.meteredCost}
  from ${teamRunSpend}
  where ${teamRunSpend.workspaceId} = ${team.workspaceId.value}
    and ${teamRunSpend.teamId} = ${team.teamId.value}
    and ${teamRunSpend.spentAt} >= ${iso(window.from)}::timestamptz
    and ${teamRunSpend.spentAt} < ${iso(window.to)}::timestamptz`;

export const spentPriced = sql`spent.cost is not null and coalesce(spent.currency, '') <> ''`;

export const spentInOrder = sql`spent.ended_at, spent.run_id collate "C"`;

/** The station and Agent chat runs that were priced, which the slices and the flow split. */
const pricedIn = (team: TeamInPeriod, window: Window): SQL => sql`
  select spent.*, row_number() over (order by ${spentInOrder}) as place
  from (${spentIn(team, window)}) as spent
  where ${spentPriced} and spent.source in (${TASK_RUN_SOURCE}, ${AGENT_CHAT_SOURCE})`;

const sharesOf = sql`
  select repository.value #>> '{}' as key, repository.position, priced.cost::float8 / jsonb_array_length(priced.repositories) as amount
  from jsonb_array_elements(priced.repositories) with ordinality as repository(value, position)
  union all
  select null, 1, priced.cost::float8
  where jsonb_array_length(priced.repositories) = 0`;

const toolModelsSpent = sql`priced.metered_calls > 0 and priced.metered_cost is not null`;

// A repository's name is the same whatever its case, so its spend counts under one name: the spelling its first run gave it.
const repositoryShares = sql`
  shared as (
    select priced.place, priced.station_id, share.key, share.position, share.amount, lower(share.key) as name_key
    from priced cross join lateral (${sharesOf}) as share
  ),
  spelled as (
    select shared.name_key, (array_agg(shared.key order by shared.place, shared.position))[1] as key
    from shared
    group by shared.name_key
  )`;

const stationRunsIn = (runs: SQL): SQL =>
  sql`count(*) filter (where ${runs}.station_id is not null)::int`;

const stationRuns = stationRunsIn(sql`priced`);

const firstAt = (offset: SQL, place: SQL = sql`priced.place`): SQL =>
  sql`min(array[${place}::int, (${offset})::int])`;

const placeOf = ([run, offset]: [number, number]): CostPlace => ({
  run,
  offset,
});

const spendingIn = async (
  db: DrizzleDatabase,
  team: TeamInPeriod,
): Promise<readonly SpendingRow[]> => {
  const { current, previous } = team.period;
  const result = await db.execute<SpendingRow>(sql`
    select
      spent.ended_at >= ${asUtc(current.from)} as is_current,
      sum(spent.cost::float8 order by ${spentInOrder}) filter (where ${spentPriced}) as amount,
      min(spent.currency) filter (where ${spentPriced}) as currency,
      count(distinct spent.currency) filter (where ${spentPriced})::int as currencies,
      count(*) filter (where not (${spentPriced}))::int as unpriced,
      sum(spent.metered_cost::float8 order by ${spentInOrder}) filter (where ${spentPriced} and spent.metered_cost is not null) as metered_amount
    from (${spentIn(team, { from: previous.from, to: current.to })}) as spent
    group by 1
  `);

  return result.rows;
};

const sharesIn = async (
  db: DrizzleDatabase,
  team: TeamInPeriod,
): Promise<readonly CostShareCount[]> => {
  const result = await db.execute<ShareRow>(sql`
    with priced as (${pricedIn(team, team.period.current)}),
    ${repositoryShares}
    select 'harness' as part, priced.harness as key, sum(priced.harness_cost::float8 order by priced.place) as amount, count(*)::int as runs, ${stationRuns} as station_runs, ${firstAt(sql`0`)} as first
    from priced group by priced.harness
    union all
    select 'model', priced.model, sum(priced.harness_cost::float8 order by priced.place), count(*)::int, ${stationRuns}, ${firstAt(sql`0`)}
    from priced group by priced.model
    union all
    select 'tool-models', null, sum(priced.metered_cost::float8 order by priced.place), count(*)::int, ${stationRuns}, ${firstAt(sql`1`)}
    from priced where ${toolModelsSpent}
    having count(*) > 0
    union all
    select 'station', priced.station_id, sum(priced.cost::float8 order by priced.place), count(*)::int, ${stationRuns}, ${firstAt(sql`1`)}
    from priced group by priced.station_id
    union all
    select 'repository', spelled.key, sum(shared.amount order by shared.place, shared.position), count(*)::int, ${stationRunsIn(sql`shared`)}, ${firstAt(sql`1 + shared.position`, sql`shared.place`)}
    from shared join spelled on spelled.name_key is not distinct from shared.name_key
    group by spelled.key
  `);

  return result.rows.map((row) => ({
    part: row.part,
    key: row.key,
    amount: row.amount,
    runs: row.runs,
    stationRuns: row.station_runs,
    first: placeOf(row.first),
  }));
};

export const sourcesIn = async (
  db: DrizzleDatabase,
  team: TeamInPeriod,
): Promise<readonly SourceSpendCount[]> => {
  const result = await db.execute<SourceRow>(sql`
    select spent.source, sum(spent.cost::float8 order by ${spentInOrder}) as amount, count(*)::int as runs
    from (${spentIn(team, team.period.current)}) as spent
    where ${spentPriced}
    group by spent.source
    order by spent.source collate "C"
  `);

  return result.rows.map((row) => ({
    source: row.source,
    amount: row.amount,
    runs: row.runs,
  }));
};

const linksIn = async (
  db: DrizzleDatabase,
  team: TeamInPeriod,
): Promise<readonly CostLinkCount[]> => {
  const result = await db.execute<LinkRow>(sql`
    with priced as (${pricedIn(team, team.period.current)}),
    ${repositoryShares}
    select 'model' as source_kind, priced.model as source_key, 'station' as target_kind, priced.station_id as target_key, sum(priced.harness_cost::float8 order by priced.place) as amount, ${firstAt(sql`0`)} as first
    from priced group by priced.model, priced.station_id
    union all
    select 'tool-models', null, 'station', priced.station_id, sum(priced.metered_cost::float8 order by priced.place), ${firstAt(sql`1`)}
    from priced where ${toolModelsSpent}
    group by priced.station_id
    union all
    select 'station', shared.station_id, 'repository', spelled.key, sum(shared.amount order by shared.place, shared.position), ${firstAt(sql`shared.position`, sql`shared.place`)}
    from shared join spelled on spelled.name_key is not distinct from shared.name_key
    group by shared.station_id, spelled.key
  `);

  return result.rows.map((row) => ({
    source: { kind: row.source_kind, key: row.source_key },
    target: { kind: row.target_kind, key: row.target_key },
    amount: row.amount,
    first: placeOf(row.first),
  }));
};

const cacheIn = async (
  db: DrizzleDatabase,
  team: TeamInPeriod,
): Promise<readonly CacheRow[]> => {
  const known = sql`ran.input_tokens is not null and ran.cache_read_tokens is not null`;
  const result = await db.execute<CacheRow>(sql`
    with ran as (${runsIn(team, team.period.current, ran)})
    select
      ran.station_id,
      grouping(ran.station_id)::int as all_stations,
      min(ran.place)::float8 as first,
      count(*) filter (where ${known})::int as known,
      sum(ran.input_tokens) filter (where ${known})::float8 as input,
      sum(ran.cache_read_tokens) filter (where ${known})::float8 as cache_read,
      sum(ran.cache_write_tokens) filter (where ${known})::float8 as cache_write
    from ran
    group by grouping sets ((), (ran.station_id))
  `);

  return result.rows;
};

const cacheTotalsOf = (row: CacheRow | undefined): CacheTotals | null =>
  row && row.known > 0
    ? {
        input: row.input ?? 0,
        cacheRead: row.cache_read ?? 0,
        cacheWrite: row.cache_write,
      }
    : null;

export const costCountsIn = async (
  db: DrizzleDatabase,
  team: TeamInPeriod,
): Promise<CostCountsInPeriod> => {
  const spending = await spendingIn(db, team);
  const sources = await sourcesIn(db, team);
  const shares = await sharesIn(db, team);
  const links = await linksIn(db, team);
  const cache = await cacheIn(db, team);
  const now = spending.find((each) => each.is_current);
  const before = spending.find((each) => !each.is_current);
  const current: CostCounts = {
    spend: now ? spendOf(now) : null,
    meteredSpend: now ? meteredSpendOf(now) : null,
    unpriced: now?.unpriced ?? 0,
    mixedCurrencies: (now?.currencies ?? 0) > 1,
    sources,
    shares,
    links,
    cache: cacheTotalsOf(cache.find((each) => each.all_stations === 1)),
    cacheByStation: cache.flatMap((row) =>
      row.all_stations === 0 && row.station_id !== null
        ? [
            {
              stationId: row.station_id,
              first: row.first,
              cache: cacheTotalsOf(row),
            },
          ]
        : [],
    ),
  };

  return { current, spendBefore: before ? spendOf(before) : null };
};
