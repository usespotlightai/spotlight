import type { AgentsPort } from '@agents/application/ports/agents.port';
import type { MemberDirectoryPort } from '@identity/application/ports/member-directory.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { WorkAccess } from '@work/application/services/work-access.service';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';

/**
 * Gives a new task to the default agent of its line, and to a person whom that agent writes to. A task that is open already
 * keeps whom it has.
 */
export class LineAgents {
  constructor(
    private readonly agents: Pick<AgentsPort, 'ofTeam'>,
    private readonly members: Pick<MemberDirectoryPort, 'byEmail'>,
    private readonly teams: Pick<WorkAccess, 'membersOf'>,
  ) {}

  async lookAfter(task: Task, line: LineMap): Promise<Task> {
    if (line.defaultAgent === null) {
      return task;
    }

    const agent = task.follower ? null : await this.defaultOf(line);

    return this.assigned(agent ? task.followedForLine(agent) : task, line);
  }

  // Null also where the team does not have the agent that the line names. People get the questions then.
  async defaultOf({
    teamId,
    defaultAgent,
  }: LineMap): Promise<SpeakingAgent | null> {
    const agent =
      defaultAgent === null
        ? undefined
        : (await this.agents.ofTeam(teamId)).find(
            (each) => each.key === defaultAgent,
          );

    return agent
      ? SpeakingAgent.of({ id: agent.id.value, name: agent.name })
      : null;
  }

  // What nobody has goes to the default assignee, whoever or whatever opened the task, so that the agent writes to one
  // person and not to everybody.
  private async assigned(task: Task, line: LineMap): Promise<Task> {
    if (task.assignee || !nonEmpty(line.defaultAssignee)) {
      return task;
    }

    const [lineDefault, members] = await Promise.all([
      this.members.byEmail(line.workspaceId, line.defaultAssignee),
      this.teams.membersOf(line.teamId),
    ]);

    return members
      ? task.assignedOnOpening({ named: null, lineDefault }, members)
      : task;
  }
}
