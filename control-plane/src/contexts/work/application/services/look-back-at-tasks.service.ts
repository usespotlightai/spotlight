import type { AgentsPort } from '@agents/application/ports/agents.port';
import type { WakeUpsPort } from '@agents/application/ports/wake-ups.port';
import type { WakeUpRefusedIntegrationEvent } from '@shared-kernel/application/integration-events/wake-up-refused.integration-event';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { GoalNews } from '@work/application/services/goal-news.service';
import type { TaskFinished } from '@work/domain/events/task-finished.event';
import type { TaskPullRequestClosed } from '@work/domain/events/task-pull-request-closed.event';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { GoalRepository } from '@work/domain/repositories/goal.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { SkippedLook } from '@work/domain/value-objects/skipped-look.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';

const LOOK = 'team-task-ended';

// The same completion counts once. A task that is reopened and completed again can leave more behind.
const keyOf = (task: TaskId, at: Date): string =>
  `${LOOK}:${task.value}:${at.getTime()}`;

const taskIn = (key: string): TaskId | null => {
  const [, task] = key.split(':');

  return nonEmpty(task) ? TaskId.of(task) : null;
};

/** Lets an agent look what a completed task leaves behind: the one whose goal it serves, the one that follows it, else
 * the team's oldest. */
export class LookBackAtTasks {
  constructor(
    private readonly tasks: Pick<TaskRepository, 'find'>,
    private readonly lines: Pick<LineMapsPort, 'findByStation'>,
    private readonly agents: Pick<AgentsPort, 'find' | 'oldestOfTeam'>,
    private readonly wakeUps: Pick<WakeUpsPort, 'request'>,
    private readonly chats: Pick<ChatRepository, 'mainOf' | 'save'>,
    private readonly goals: Pick<GoalRepository, 'find'>,
    private readonly news: Pick<GoalNews, 'tell'>,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
  ) {}

  /** Its pull request can also be merged after it is completed. Both together are one completion. One that finished
   * where it was, and that a person completes later, is looked at again. */
  async onFinishedOrMerged(
    event: TaskFinished | TaskPullRequestClosed,
  ): Promise<void> {
    const task = await this.tasks.find(event.taskId);

    if (!task?.finishedAt) {
      return;
    }

    const line = await this.lines.findByStation(task.stationId);

    if (!task.callsForALookBack(line)) {
      return;
    }

    const goal = task.goal && (await this.goals.find(task.goal));

    if (goal?.isActive) {
      await this.news.tell(goal, {
        kind: 'task-ended',
        occurrence: `task-merged:${task.id.value}:${+task.finishedAt}`,
        subject: task.title.value,
        instruction: `Its task ${task.id.value} is completed and merged. Tasks that waited only for it start by themselves. Check what it did against what done means, and whether it already covers a part of the open tasks. Then go on with the goal.`,
      });

      return;
    }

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
        kind: LOOK,
        key: keyOf(task.id, task.finishedAt),
        subject: task.title.value,
        instruction: `The team completed task ${task.id.value}. Read it with \`spotlight tools call open-tasks --task ${task.id.value}\`. It names its pull requests.`,
      },
    });
  }

  /** The agent is paused, or near or at its ceiling, so its chat says what it did not look at. */
  async onRefused(event: WakeUpRefusedIntegrationEvent): Promise<void> {
    const tasks = event.causes.flatMap((cause) => {
      const id = cause.kind === LOOK ? taskIn(cause.key) : null;

      return id ? [{ id, title: TaskTitle.of(cause.subject) }] : [];
    });

    if (tasks.length === 0) {
      return;
    }

    await this.transaction.inTransaction(async () => {
      const main = await this.chats.mainOf(AgentId.of(event.agentId));
      const told = main?.skippedLook(
        SkippedLook.of({
          reference: event.wakeUpId,
          because: event.because,
          tasks,
        }),
        this.clock.now(),
      );

      if (told && told !== main) {
        await this.chats.save(told);
      }
    });
  }
}
