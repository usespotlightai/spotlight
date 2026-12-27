import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

/** Whose stacks are made one at a time: a task's, or a run's where the run belongs to no task. */
export type StackedFor = TaskId | RunId;

export const CHANGE_STACK_LOCKS = Symbol('CHANGE_STACK_LOCKS');

export interface ChangeStackLocksPort {
  stackingFor<T>(owner: StackedFor, work: () => Promise<T>): Promise<T>;
}
