import {
  type EventProjection,
  projecting,
} from '@shared-kernel/application/ports/event-projection.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { LetGoArchivesOfDeletedWork } from '@work/application/events/handlers/let-go-archives-of-deleted-work.handler';
import type { RetireTaskSandbox } from '@work/application/events/handlers/retire-task-sandbox.handler';
import type { ChatDeleted } from '@work/domain/events/chat-deleted.event';
import type { TaskDeleted } from '@work/domain/events/task-deleted.event';
import type { TaskStartedOver } from '@work/domain/events/task-started-over.event';

const startedOver = (event: DomainEvent): event is TaskStartedOver =>
  event.kind === 'task.started-over';

const taskDeleted = (event: DomainEvent): event is TaskDeleted =>
  event.kind === 'task.deleted';

const chatDeleted = (event: DomainEvent): event is ChatDeleted =>
  event.kind === 'chat.deleted';

// Projections run in the transaction that records the event.
export const workProjections = (
  taskSandbox: RetireTaskSandbox,
  deletedWorkArchives: LetGoArchivesOfDeletedWork,
): readonly EventProjection[] => [
  projecting(
    'work.replace-sandbox-of-started-over-task',
    startedOver,
    (event) => taskSandbox.onStartedOver(event),
  ),
  projecting('work.let-go-archives-of-deleted-task', taskDeleted, (event) =>
    deletedWorkArchives.onTaskDeleted(event),
  ),
  projecting('work.let-go-archives-of-deleted-chat', chatDeleted, (event) =>
    deletedWorkArchives.onChatDeleted(event),
  ),
];
