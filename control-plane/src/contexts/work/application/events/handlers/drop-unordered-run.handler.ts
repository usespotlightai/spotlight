import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { AgentWakeUps } from '@work/application/services/agent-wake-ups.service';
import type { ChatDispatching } from '@work/application/services/dispatch-chat.service';
import type { DispatchRefused } from '@work/domain/events/dispatch-refused.event';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';

export class DropUnorderedRun {
  constructor(
    private readonly tasks: TaskRepository,
    private readonly chats: ChatRepository,
    private readonly dispatch: ChatDispatching,
    private readonly wakeUps: Pick<AgentWakeUps, 'toldOfLate'>,
    private readonly clock: ClockPort,
  ) {}

  async ofTask(event: DispatchRefused): Promise<void> {
    const task = event.taskId ? await this.tasks.find(event.taskId) : null;

    if (task?.hasCurrentRun(event.runId)) {
      await this.tasks.save(task.dropUnstartedRun(event.runId));
    }
  }

  async ofChat(event: DispatchRefused): Promise<void> {
    const found = event.chatId ? await this.chats.find(event.chatId) : null;

    if (found?.hasCurrentRun(event.runId)) {
      const chat = await this.wakeUps.toldOfLate(found, event.runId);
      const left = chat.runNotStarted(event.runId);

      await this.chats.save(
        chat.followsUpOnceOver(event.runId, event.because === 'withdrawn')
          ? await this.dispatch.takenUp(left)
          : left.resolvedOnceItsQuestionIsOver(this.clock.now()),
      );
    }
  }
}
