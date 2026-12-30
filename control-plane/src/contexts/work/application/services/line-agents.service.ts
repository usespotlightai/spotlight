import type { AgentsPort } from '@agents/application/ports/agents.port';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';

/** Gives a new task to the default agent of its line. A task that is open already keeps whom it has. */
export class LineAgents {
  constructor(private readonly agents: Pick<AgentsPort, 'ofTeam'>) {}

  async lookAfter(task: Task, line: LineMap): Promise<Task> {
    const agent = task.follower ? null : await this.defaultOf(line);

    return agent ? task.followedForLine(agent) : task;
  }

  // Null also where the team does not have the agent that the line names. People get the questions then.
  private async defaultOf({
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
}
