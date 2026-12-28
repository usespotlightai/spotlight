import type { AgentsPort } from '@agents/application/ports/agents.port';
import type { WakeUpsPort } from '@agents/application/ports/wake-ups.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { TaskFinished } from '@work/domain/events/task-finished.event';
import type { TaskRepository } from '@work/domain/repositories/task.repository';

/** Lets an agent look what a completed task leaves behind: the one that follows it, else the team's oldest. */
export class LookBackAtTasks {
  constructor(
    private readonly tasks: Pick<TaskRepository, 'find'>,
    private readonly lines: Pick<LineMapsPort, 'findByStation'>,
    private readonly agents: Pick<AgentsPort, 'find' | 'oldestOfTeam'>,
    private readonly wakeUps: Pick<WakeUpsPort, 'request'>,
  ) {}

  async onFinished(event: TaskFinished): Promise<void> {
    const task = await this.tasks.find(event.taskId);

    if (!task?.callsForALookBack) {
      return;
    }

    const line = await this.lines.findByStation(task.stationId);
    // The one that follows it can be gone.
    const agent =
      (task.follower && (await this.agents.find(task.follower.id))) ??
      (line && (await this.agents.oldestOfTeam(line.teamId)));

    if (!agent) {
      return;
    }

    await this.wakeUps.request({
      agentId: agent.id,
      place: { kind: 'main' },
      cause: {
        kind: 'team-task-ended',
        // Once for each task and agent, also when it is reopened and completed again.
        key: `team-task-ended:${task.id.value}`,
        subject: task.title.value,
        instruction: `The team completed task ${task.id.value}. Read it with \`spotlight tools call open-tasks --task ${task.id.value}\`. It names its pull requests.`,
      },
    });
  }
}
