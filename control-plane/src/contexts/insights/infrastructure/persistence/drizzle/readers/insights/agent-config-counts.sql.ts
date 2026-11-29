import type {
  AgentConfigFilter,
  TeamInPeriod,
} from '@insights/application/ports/insights-reader.port';
import type {
  AgentConfigComparisonCounts,
  AgentConfigCounts,
} from '@insights/domain/services/agent-config-comparison';
import {
  counted,
  endedIn,
  type GroupColumns,
  groupCountsOfRow,
  measuredColumns,
  onTeam,
  ran,
  tallyColumns,
} from '@insights/infrastructure/persistence/drizzle/readers/insights/run-fact.sql';
import { runFact } from '@insights/infrastructure/persistence/drizzle/schemas/insights.schema';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { type SQL, sql } from 'drizzle-orm';

interface AgentConfigRow extends GroupColumns, Record<string, unknown> {
  readonly harness: string;
  readonly model: string | null;
  readonly effort: string | null;
  readonly profile_key: string | null;
  readonly with_human_action_or_pass: number;
}

const endedFor = (team: TeamInPeriod, filter: AgentConfigFilter): SQL => {
  const { current } = team.period;

  return sql`
    select ${runFact}.* from ${runFact}
    where ${onTeam(team)}
      and ${endedIn(current.from, current.to)}
      ${filter.stationId === null ? sql`` : sql`and ${runFact.stationId} = ${filter.stationId}`}
      ${filter.size === null ? sql`` : sql`and ${runFact.size} = ${filter.size}`}`;
};

const agentConfigColumns = sql`${runFact.harness}, ${runFact.model}, ${runFact.effort}, ${runFact.profileKey}`;

const inAgentConfigOrder = sql`
  ${runFact.harness} collate "C",
  ${runFact.model} collate "C" nulls first,
  ${runFact.effort} collate "C" nulls first,
  ${runFact.profileKey} collate "C" nulls first`;

const agentConfigsIn = async (
  db: DrizzleDatabase,
  team: TeamInPeriod,
  filter: AgentConfigFilter,
): Promise<readonly AgentConfigRow[]> => {
  const result = await db.execute<AgentConfigRow>(sql`
    select
      ${runFact.harness} as harness,
      ${runFact.model} as model,
      ${runFact.effort} as effort,
      ${runFact.profileKey} as profile_key,
      ${tallyColumns},
      ${measuredColumns},
      ${counted(sql`${ran} and (${runFact.decidingAction} is not null or ${runFact.answeredAt} is not null or ${runFact.passedTo} is not null)`)} as with_human_action_or_pass
    from (${endedFor(team, filter)}) as ${runFact}
    where ${ran}
    group by ${agentConfigColumns}
    order by ${inAgentConfigOrder}
  `);

  return result.rows;
};

export const agentConfigCountsIn = async (
  db: DrizzleDatabase,
  team: TeamInPeriod,
  filter: AgentConfigFilter,
): Promise<AgentConfigComparisonCounts> => {
  const agentConfigs = await agentConfigsIn(db, team, filter);

  return {
    agentConfigs: agentConfigs.map((row): AgentConfigCounts => ({
      harness: row.harness,
      model: row.model,
      effort: row.effort,
      profileKey: row.profile_key,
      counts: groupCountsOfRow(row),
      withHumanActionOrPass: row.with_human_action_or_pass,
    })),
  };
};
