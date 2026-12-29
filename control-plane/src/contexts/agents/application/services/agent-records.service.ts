import type {
  AgentRecord,
  AgentRoutineRecord,
} from '@agents/application/contracts/agent-record.contract';
import type { AgentRecordsPort } from '@agents/application/ports/agent-records.port';
import type { Agent } from '@agents/domain/aggregates/agent.aggregate';
import type { AgentRepository } from '@agents/domain/repositories/agent.repository';
import type { RoutineDefinition } from '@agents/domain/value-objects/routine-definition.vo';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

const routineRecordOf = ({
  key,
  trigger: { value: trigger },
  instruction,
}: RoutineDefinition): AgentRoutineRecord =>
  trigger.kind === 'schedule'
    ? {
        key,
        cron: trigger.cron,
        timezone: trigger.timezone,
        on: null,
        match: {},
        instruction,
      }
    : {
        key,
        cron: null,
        timezone: null,
        on: trigger.event,
        match: trigger.match,
        instruction,
      };

export const recordOf = (agent: Agent): AgentRecord => ({
  id: agent.id.value,
  version: agent.version,
  teamId: agent.teamId.value,
  key: agent.key.value,
  name: agent.name.value,
  role: agent.role.value,
  avatar: { shape: agent.look.shape, color: agent.look.color },
  prompt: agent.prompt.value,
  harness: agent.harness?.value ?? null,
  model: agent.model?.value ?? null,
  effort: agent.effort?.value ?? null,
  repositories: agent.repositories?.map((each) => each.value) ?? null,
  tools: agent.tools.map((each) => each.value),
  tasks: {
    lines: agent.tasks.lines.map((each) => each.value),
    file: agent.tasks.file,
    maxOpen: agent.tasks.maxOpen,
  },
  monthlyCeiling: agent.monthlyCeiling.dollars,
  routines: agent.routines.map(routineRecordOf),
  managedBy: agent.managedBy,
});

export class AgentRecords implements AgentRecordsPort {
  constructor(private readonly agents: AgentRepository) {}

  async withId(id: AgentId): Promise<AgentRecord | null> {
    const agent = await this.agents.withId(id);

    return agent && recordOf(agent);
  }

  async ofTeam(teamId: TeamId): Promise<readonly AgentRecord[]> {
    return (await this.agents.ofTeam(teamId)).map(recordOf);
  }
}
