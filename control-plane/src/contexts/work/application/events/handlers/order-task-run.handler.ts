import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { RunOrdersMapper } from '@work/application/mappers/run-orders.mapper';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { DispatchTask } from '@work/application/services/dispatch-task.service';
import type { VariantLines } from '@work/application/services/variant-lines.service';
import { Dispatch } from '@work/domain/aggregates/dispatch.aggregate';
import type { TaskRunAssigned } from '@work/domain/events/task-run-assigned.event';
import type { DispatchRepository } from '@work/domain/repositories/dispatch.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';

export class OrderTaskRun {
  constructor(
    private readonly tasks: TaskRepository,
    private readonly lines: LineMapsPort,
    private readonly dispatches: DispatchRepository,
    private readonly dispatching: DispatchTask,
    private readonly clock: ClockPort,
    private readonly variants: VariantLines,
  ) {}

  async on(event: TaskRunAssigned): Promise<void> {
    const task = await this.tasks.find(event.taskId);

    if (!task?.hasCurrentRun(event.runId)) {
      return;
    }

    if (await this.dispatches.find(event.runId)) {
      return;
    }

    const live = await this.lines.findByStation(task.stationId);
    const varied = live ? await this.variants.forTask(task, live) : null;
    const line = varied?.line ?? null;
    const ordered = line
      ? await this.dispatching.ordered({ task, line, runId: event.runId })
      : null;
    const ordering = {
      id: event.runId,
      workspaceId: task.workspaceId,
      teamId: line?.teamId ?? null,
      subject: {
        kind: 'task' as const,
        taskId: task.id,
        revision: task.revision,
        stationId: task.stationId,
        driver: task.driverOf(event.runId),
      },
      configuredAs: ordered?.configuredAs ?? null,
      variant: ordered?.configuredAs ? (varied?.variant ?? null) : null,
      repositories: ordered?.repositories ?? [],
      toolsOnMarks: ordered?.toolsOnMarks ?? [],
      briefedTask: ordered?.briefedTask ?? null,
      briefing: ordered?.order.spec.briefing ?? null,
      briefedMemories: ordered?.briefedMemories,
      now: this.clock.now(),
    };

    await this.dispatches.add(
      ordered
        ? Dispatch.ordered({
            ...ordering,
            order: RunOrdersMapper.toDispatchOrder(ordered.order),
          })
        : Dispatch.unorderable(ordering),
    );
  }
}
