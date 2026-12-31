import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const HAPPENINGS = Symbol('HAPPENINGS');

/** Something that happened outside, as an integration reports it. */
export interface Happening {
  readonly workspaceId: WorkspaceId;
  readonly teamIds: readonly TeamId[];
  // As in github.checks.failed.
  readonly event: string;
  // What a routine can match, by field, as in branch.
  readonly facts: Readonly<Record<string, string>>;
  // Names the occurrence: the same key counts once.
  readonly key: string;
  // It comes from a task that an agent started, so it wakes no agent.
  readonly causedByTask: boolean;
  // The open tasks that it is about, also one that a line has just made of it.
  // Asked only when a routine waits for it.
  openTasks(): Promise<
    readonly { readonly id: TaskId; readonly teamId: TeamId }[]
  >;
}

export interface HappeningsPort {
  // Wakes the agents of these teams that have a routine for it.
  arrived(happening: Happening): Promise<void>;
}
