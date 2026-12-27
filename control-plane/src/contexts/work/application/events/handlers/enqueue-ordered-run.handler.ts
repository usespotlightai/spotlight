import type {
  RunCancellation,
  RunsPort,
} from '@runs/application/ports/runs.port';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunOrdersMapper } from '@work/application/mappers/run-orders.mapper';
import type { AgentWakeUps } from '@work/application/services/agent-wake-ups.service';
import type { Dispatch } from '@work/domain/aggregates/dispatch.aggregate';
import type { DispatchOrdered } from '@work/domain/events/dispatch-ordered.event';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { DispatchRepository } from '@work/domain/repositories/dispatch.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';

export class EnqueueOrderedRun {
  constructor(
    private readonly dispatches: DispatchRepository,
    private readonly tasks: TaskRepository,
    private readonly chats: ChatRepository,
    private readonly runs: RunsPort,
    private readonly wakeUps: Pick<AgentWakeUps, 'starting'>,
  ) {}

  async on(event: DispatchOrdered): Promise<void> {
    const dispatch = await this.dispatches.find(event.runId);

    if (!dispatch || dispatch.settled) {
      return;
    }

    if (dispatch.ending) {
      await this.dispatches.save(dispatch.enqueuedAsRun());
      return;
    }

    if (!(await this.stillHeld(dispatch))) {
      const { was } = await this.cancelled(dispatch.id);

      await this.dispatches.save(dispatch.noLongerHeld(was !== 'unknown'));
      return;
    }

    const order = dispatch.order;

    if (!order) {
      return;
    }

    if (dispatch.subject.kind === 'chat') {
      const chat = await this.chats.find(dispatch.subject.chatId);

      if (chat && !(await this.wakeUps.starting(chat, dispatch.id))) {
        await this.dispatches.save(dispatch.refusedFor('withdrawn'));
        return;
      }
    }

    const enqueueing = await this.runs.enqueue(
      RunOrdersMapper.toRunOrder(order),
    );

    if (enqueueing.outcome === 'refused') {
      await this.dispatches.save(dispatch.refusedFor('order-refused'));
      return;
    }

    await this.markEnqueued(dispatch.id);
  }

  private async markEnqueued(runId: RunId): Promise<void> {
    const dispatch = await this.dispatches.find(runId);

    // Another server took this delivery over and refused the order while this one made its run.
    if (dispatch?.refusedBecause) {
      await this.cancelled(runId);
      return;
    }

    if (!dispatch || dispatch.settled) {
      return;
    }

    if (!(await this.stillHeld(dispatch))) {
      await this.cancelled(runId);
    }

    await this.dispatches.save(dispatch.enqueuedAsRun());
  }

  private cancelled(runId: RunId): Promise<RunCancellation> {
    return this.runs.cancel(
      runId,
      'Task moved on before a runner claimed the run.',
    );
  }

  private async stillHeld(dispatch: Dispatch): Promise<boolean> {
    const subject = dispatch.subject;

    if (subject.kind === 'task') {
      const task = await this.tasks.find(subject.taskId);

      return task?.hasCurrentRun(dispatch.id) ?? false;
    }

    if (subject.kind === 'chat') {
      const chat = await this.chats.find(subject.chatId);

      return chat?.hasCurrentRun(dispatch.id) ?? false;
    }

    return false;
  }
}
