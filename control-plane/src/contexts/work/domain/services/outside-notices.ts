import type { Task } from '@work/domain/aggregates/task.aggregate';
import type { PullRequestOpened } from '@work/domain/events/pull-request-opened.event';
import type { TaskAgentSpoke } from '@work/domain/events/task-agent-spoke.event';
import type { TaskAskLeftToPeople } from '@work/domain/events/task-ask-left-to-people.event';
import type { TaskAsked } from '@work/domain/events/task-asked.event';
import type { TaskFailed } from '@work/domain/events/task-failed.event';
import type { TaskFinished } from '@work/domain/events/task-finished.event';
import type { TaskOpened } from '@work/domain/events/task-opened.event';

export type NoticedTaskEvent =
  | TaskOpened
  | PullRequestOpened
  | TaskAsked
  | TaskAskLeftToPeople
  | TaskAgentSpoke
  | TaskFinished
  | TaskFailed;

export const notifiesOutsideTools = (event: NoticedTaskEvent): boolean =>
  event.kind !== 'task.opened' || event.fromIntegration;

// While an agent answers first, nobody else is asked. They are once it leaves the question to them.
export const asksPeopleNow = (
  event: NoticedTaskEvent,
  task: Pick<Task, 'firstResponder'>,
): boolean => event.kind !== 'task.asked' || task.firstResponder === null;
