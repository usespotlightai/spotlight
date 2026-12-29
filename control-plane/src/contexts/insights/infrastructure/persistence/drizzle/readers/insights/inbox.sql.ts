import type { TeamInPeriod } from '@insights/application/ports/insights-reader.port';
import { atWithin } from '@insights/infrastructure/persistence/drizzle/readers/insights/run-fact.sql';
import { ofTeamTaskActions } from '@insights/infrastructure/persistence/drizzle/readers/insights/team-scope.sql';
import { taskAction } from '@insights/infrastructure/persistence/drizzle/schemas/insights.schema';
import { type SQL, sql } from 'drizzle-orm';

const askedAtOf = (ask: SQL): SQL => sql`(${ask}->>'at')::timestamptz`;

// What became of that question. Null when no agent had to do with it.
const handlingOf = (ask: SQL): SQL => sql`(
  select handling.value
  from jsonb_array_elements(${taskAction.questionHandlings}) as handling(value)
  where handling.value->>'askedAt' = ${ask}->>'at'
  limit 1
)`;

const reachedPeopleAt = (ask: SQL, handling: SQL): SQL => sql`(
  case
    when ${handling} is null then ${askedAtOf(ask)}
    else (${handling}->>'reachedPeopleAt')::timestamptz
  end
)`;

// When people got a question of a task. Null while an agent has it, and when one answered it before.
export const questionReachedPeopleAt = (ask: SQL): SQL =>
  reachedPeopleAt(ask, handlingOf(ask));

// The questions that reached people from `from` up to `to`. The wait ends at the first thing that a person does or at the
// answer of an agent. `acted_at` is when a person ended it, and is null when nobody waited for that person.
export const inboxWaits = (team: TeamInPeriod, from: Date, to: Date): SQL => {
  const ask = sql`ask.value`;
  const actedAt = sql`(act.value->>'at')::timestamptz`;

  return sql`(
    select
      ended.task_id,
      ended.last_action_at,
      ended.station_id,
      ended.reached_at,
      ended.taken,
      least(ended.person_at, ended.agent_at) as ended_at,
      case
        when not ended.taken
          and (ended.agent_at is null or ended.person_at <= ended.agent_at)
        then ended.person_at
      end as acted_at
    from (
      select
        reached.*,
        least(
          reached.taken_at,
          (
            select min(${actedAt})
            from jsonb_array_elements(reached.actions) as act(value)
            where ${actedAt} >= reached.reached_at
              and (reached.next_at is null or ${actedAt} < reached.next_at)
          )
        ) as person_at
      from (
        select
          asks.*,
          ${reachedPeopleAt(sql`asks.value`, sql`asks.handling`)} as reached_at,
          (asks.handling->>'answeredAt')::timestamptz as agent_at,
          (asks.handling->>'takenAt')::timestamptz as taken_at,
          coalesce((asks.handling->>'takenByAPerson')::boolean, false) as taken
        from (
          select
            ${taskAction.taskId} as task_id,
            ${taskAction.lastActionAt} as last_action_at,
            ask.value->>'stationId' as station_id,
            ask.value as value,
            ${handlingOf(ask)} as handling,
            lead(${askedAtOf(ask)}) over (
              partition by ${taskAction.taskId}
              order by ${askedAtOf(ask)}, ask.position
            ) as next_at,
            ${taskAction.actions} as actions
          from ${taskAction}
          cross join lateral jsonb_array_elements(${taskAction.asks})
            with ordinality as ask(value, position)
          where ${ofTeamTaskActions(team)}
        ) as asks
      ) as reached
      where ${atWithin(sql`reached.reached_at`, { from, to })}
    ) as ended
  ) as waits`;
};
