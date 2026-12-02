import {
  type EventProjection,
  projecting,
} from '@shared-kernel/application/ports/event-projection.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { RetireTaskSandbox } from '@work/application/events/handlers/retire-task-sandbox.handler';
import type { TaskStartedOver } from '@work/domain/events/task-started-over.event';

const startedOver = (event: DomainEvent): event is TaskStartedOver =>
  event.kind === 'task.started-over';

// Projections run in the transaction that records the event.
export const workProjections = (
  taskSandbox: RetireTaskSandbox,
): readonly EventProjection[] => [
  projecting(
    'work.replace-sandbox-of-started-over-task',
    startedOver,
    (event) => taskSandbox.onStartedOver(event),
  ),
];
