import type { TeamInPeriod } from '@insights/application/ports/insights-reader.port';
import type {
  AdoptionCounts,
  HumanActivity,
} from '@insights/domain/services/adoption';
import type { HumanLoadCounts } from '@insights/domain/services/human-load';
import { NO_SPREAD, type Spread } from '@insights/domain/services/measures';
import { NEVER_LEFT } from '@insights/domain/services/people-counts';
import type {
  AgentAnswers,
  PeopleCounts,
} from '@insights/domain/services/people-counts';
import {
  LEFT_BECAUSE,
  type LeftBecause,
} from '@insights/domain/value-objects/left-because';
import { inboxWaits } from '@insights/infrastructure/persistence/drizzle/readers/insights/inbox.sql';
import {
  asUtc,
  atWithin,
  counted,
  factsInPeriod,
  inLastActionOrder,
  isCurrent,
  msOf,
  ran,
  spreadOver,
  withResolution,
} from '@insights/infrastructure/persistence/drizzle/readers/insights/run-fact.sql';
import {
  ofTeamTaskActions,
  teamActivity,
} from '@insights/infrastructure/persistence/drizzle/readers/insights/team-scope.sql';
import {
  runFact,
  taskAction,
} from '@insights/infrastructure/persistence/drizzle/schemas/insights.schema';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { firstOf } from '@shared-kernel/domain/item-at';
import { type SQL, sql } from 'drizzle-orm';

interface AsksRow extends Record<string, unknown> {
  readonly is_current: boolean;
  readonly asks: number;
  readonly unanswered: number;
  readonly to_answer: Spread;
  readonly task_ids: string[];
}

interface AgentAnswersRow extends Record<string, unknown> {
  readonly answered: number;
  readonly left_to_people: number;
  readonly left_because: Readonly<Record<LeftBecause, number>>;
  readonly corrected: number;
}

interface RunsRow extends Record<string, unknown> {
  readonly is_current: boolean;
  readonly tasks: number;
  readonly runs: number;
  readonly sent_back: number;
}

interface DismissedRow extends Record<string, unknown> {
  readonly is_current: boolean;
  readonly dismissed: number;
  readonly task_ids: string[];
}

interface ActivityRow extends Record<string, unknown> {
  readonly person: string;
  readonly opened: number;
  readonly actions: number;
  readonly chats: number;
  readonly last_active_ms: number | null;
  readonly first_ms: number;
  readonly now: boolean;
  readonly before: boolean;
  readonly weekly: boolean;
  readonly monthly: boolean;
}

const asksIn = async (
  db: DrizzleDatabase,
  team: TeamInPeriod,
): Promise<readonly AsksRow[]> => {
  const { current, previous } = team.period;
  const answerMs = msOf(sql`asked.acted_at - asked.reached_at`);
  const result = await db.execute<AsksRow>(sql`
    with asked as (
      select waits.*, waits.reached_at >= ${asUtc(current.from)} as is_current
      from ${inboxWaits(team, previous.from, current.to)}
    ), tasks as (
      select distinct is_current, task_id, last_action_at
      from asked
    )
    select
      asked.is_current,
      count(*)::int as asks,
      count(*) filter (where asked.ended_at is null)::int as unanswered,
      ${spreadOver(answerMs, sql`asked.acted_at is not null`)} as to_answer,
      (
        select ${inLastActionOrder(sql`tasks.task_id`, sql`tasks.last_action_at`)}
        from tasks
        where tasks.is_current = asked.is_current
      ) as task_ids
    from asked
    group by asked.is_current
  `);

  return result.rows;
};

const agentAnswersIn = async (
  db: DrizzleDatabase,
  team: TeamInPeriod,
): Promise<AgentAnswers> => {
  const { current } = team.period;
  const at = (fact: string): SQL =>
    sql`(handling.value->>${fact})::timestamptz`;
  const left = atWithin(at('passedOnAt'), current);
  const result = await db.execute<AgentAnswersRow>(sql`
    select
      count(*) filter (
        where ${atWithin(at('answeredBeforePeopleAt'), current)}
      )::int as answered,
      count(*) filter (where ${left})::int as left_to_people,
      jsonb_build_object(${sql.join(
        LEFT_BECAUSE.map(
          (each) =>
            sql`${each}::text, count(*) filter (where ${left} and handling.value->>'leftBecause' = ${each})`,
        ),
        sql`, `,
      )}) as left_because,
      count(*) filter (where ${atWithin(at('correctedAt'), current)})::int as corrected
    from ${taskAction}
    cross join lateral jsonb_array_elements(${taskAction.questionHandlings}) as handling(value)
    where ${ofTeamTaskActions(team)}
      and exists (
        select 1
        from jsonb_array_elements(${taskAction.asks}) as ask(value)
        where ask.value->>'at' = handling.value->>'askedAt'
      )
  `);
  const row = firstOf(result.rows);
  const because = row?.left_because ?? NEVER_LEFT;

  return {
    answered: row?.answered ?? 0,
    left: because,
    leftUnknown:
      (row?.left_to_people ?? 0) -
      Object.values(because).reduce((sum, each) => sum + each, 0),
    corrected: row?.corrected ?? 0,
  };
};

const runsIn = async (
  db: DrizzleDatabase,
  team: TeamInPeriod,
): Promise<readonly RunsRow[]> => {
  const result = await db.execute<RunsRow>(sql`
    select
      ${isCurrent} as is_current,
      count(distinct ${runFact.taskId}) filter (where ${ran})::int as tasks,
      ${counted(ran)} as runs,
      ${counted(withResolution('sent-back'))} as sent_back
    from ${factsInPeriod(team)}
    group by ${isCurrent}
  `);

  return result.rows;
};

const dismissedIn = async (
  db: DrizzleDatabase,
  team: TeamInPeriod,
): Promise<readonly DismissedRow[]> => {
  const { current, previous } = team.period;
  const at = sql`(action.value->>'at')::timestamptz`;
  const result = await db.execute<DismissedRow>(sql`
    with dismissals as (
      select
        ${taskAction.taskId} as task_id,
        ${taskAction.lastActionAt} as last_action_at,
        ${at} >= ${asUtc(current.from)} as is_current,
        count(*) as dismissed
      from ${taskAction}
      cross join lateral jsonb_array_elements(${taskAction.actions}) as action(value)
      where ${ofTeamTaskActions(team)}
        and action.value->>'kind' = 'dismissed'
        and ${atWithin(at, { from: previous.from, to: current.to })}
      group by 1, 2, 3
    )
    select
      dismissals.is_current,
      sum(dismissals.dismissed)::int as dismissed,
      ${inLastActionOrder(sql`dismissals.task_id`, sql`dismissals.last_action_at`)} as task_ids
    from dismissals
    group by dismissals.is_current
  `);

  return result.rows;
};

const activityIn = async (
  db: DrizzleDatabase,
  team: TeamInPeriod,
): Promise<readonly ActivityRow[]> => {
  const { current, previous, lastWeek, lastMonth } = team.period;
  const at = sql`activity.at`;
  const now = atWithin(at, current);
  const result = await db.execute<ActivityRow>(sql`
    select
      activity.person,
      count(*) filter (where ${now} and activity.kind = 'opened')::int as opened,
      count(*) filter (where ${now} and activity.kind = 'acted')::int as actions,
      count(*) filter (where ${now} and activity.kind = 'chatted')::int as chats,
      ${msOf(sql`max(${at}) filter (where ${now})`)} as last_active_ms,
      ${msOf(sql`min(${at})`)} as first_ms,
      bool_or(${now}) as now,
      bool_or(${atWithin(at, previous)}) as before,
      bool_or(${atWithin(at, lastWeek)}) as weekly,
      bool_or(${atWithin(at, lastMonth)}) as monthly
    from ${teamActivity(team)}
    group by activity.person
  `);

  return result.rows;
};

const loadCountsFrom = (
  current: boolean,
  asks: readonly AsksRow[],
  runs: readonly RunsRow[],
  dismissed: readonly DismissedRow[],
): HumanLoadCounts => {
  const asked = asks.find((each) => each.is_current === current);
  const ran = runs.find((each) => each.is_current === current);
  const dismissing = dismissed.find((each) => each.is_current === current);

  return {
    asks: asked?.asks ?? 0,
    unanswered: asked?.unanswered ?? 0,
    toAnswer: asked?.to_answer ?? NO_SPREAD,
    askedTaskIds: asked?.task_ids ?? [],
    tasks: ran?.tasks ?? 0,
    runs: ran?.runs ?? 0,
    sentBack: ran?.sent_back ?? 0,
    dismissed: dismissing?.dismissed ?? 0,
    dismissedTaskIds: dismissing?.task_ids ?? [],
  };
};

const byPerson = (one: HumanActivity, other: HumanActivity): number =>
  one.personId < other.personId ? -1 : one.personId > other.personId ? 1 : 0;

const adoptionCountsFrom = (
  activity: readonly ActivityRow[],
): AdoptionCounts => ({
  people: activity
    .flatMap((row): HumanActivity[] =>
      row.now && row.last_active_ms !== null
        ? [
            {
              personId: row.person,
              opened: row.opened,
              actions: row.actions,
              chats: row.chats,
              lastActiveAt: new Date(row.last_active_ms),
              firstAt: new Date(row.first_ms),
            },
          ]
        : [],
    )
    .sort(byPerson),
  before: activity.filter((row) => row.before).length,
  weekly: activity.filter((row) => row.weekly).length,
  monthly: activity.filter((row) => row.monthly).length,
});

export const peopleCountsIn = async (
  db: DrizzleDatabase,
  team: TeamInPeriod,
): Promise<PeopleCounts> => {
  const asks = await asksIn(db, team);
  const agentAnswers = await agentAnswersIn(db, team);
  const runs = await runsIn(db, team);
  const dismissed = await dismissedIn(db, team);
  const activity = await activityIn(db, team);

  return {
    load: {
      current: loadCountsFrom(true, asks, runs, dismissed),
      previous: loadCountsFrom(false, asks, runs, dismissed),
    },
    agentAnswers,
    adoption: adoptionCountsFrom(activity),
  };
};
