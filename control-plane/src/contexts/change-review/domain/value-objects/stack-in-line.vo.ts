import type { ChangeStackState } from '@change-review/domain/lifecycles/change-stack.lifecycle';
import type { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import type { DraftingJob } from '@change-review/domain/value-objects/drafting-job.vo';
import { DraftingRound } from '@change-review/domain/value-objects/drafting-round.vo';
import { RepositoryName } from '@change-review/domain/value-objects/repository-name.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

/** Where a change stack stands on its way to a session, without the change it shows, which can be large. */
export class StackInLine {
  private constructor(
    readonly id: ChangeStackId,
    readonly workspaceId: WorkspaceId,
    readonly runId: RunId | null,
    readonly taskId: TaskId | null,
    readonly repository: RepositoryName | null,
    readonly state: ChangeStackState,
    readonly held: boolean,
    readonly redrafting: boolean,
    private readonly drafting: DraftingJob,
  ) {}

  static of(input: {
    readonly id: ChangeStackId;
    readonly workspaceId: WorkspaceId;
    readonly runId: RunId | null;
    readonly taskId: TaskId | null;
    readonly repository: RepositoryName | null;
    readonly state: ChangeStackState;
    readonly held: boolean;
    readonly redrafting: boolean;
    readonly drafting: DraftingJob;
  }): StackInLine {
    return new StackInLine(
      input.id,
      input.workspaceId,
      input.runId,
      input.taskId,
      input.repository,
      input.state,
      input.held,
      input.redrafting,
      input.drafting,
    );
  }

  /** How often a draft was tried, with the try under way. */
  get attempts(): number {
    return this.drafting.job.attempts;
  }

  /** Whether a session is about to be asked for to draft it. */
  get asksForDraft(): boolean {
    return this.state === 'generating' && this.drafting.unasked;
  }

  /** Whether a session is still to be asked for to draft it, once a server takes it up. None is after its last try. */
  get awaitsDraft(): boolean {
    return (
      this.state === 'generating' &&
      !this.held &&
      !this.drafting.exhausted &&
      this.drafting.awaitsSession
    );
  }

  /** Since when a session drafts or redrafts it, null when none does. */
  get draftedSince(): Date | null {
    return (this.state === 'generating' && !this.held) || this.redrafting
      ? this.drafting.askedAt
      : null;
  }

  /** When a server takes it up for its next session. Null when one is asked for already, when it is due, or none follows. */
  restsUntil(now: Date): Date | null {
    return this.awaitsDraft && !this.drafting.job.isDue(now)
      ? this.drafting.job.nextAttemptAt
      : null;
  }

  /** When it stops waiting for the session that drafts it, or for the next one before that is asked for. */
  waitsUntil(now: Date): Date {
    return this.drafting.waitsUntil(now);
  }

  /** The session that drafts it now, or the last one that did. */
  get round(): DraftingRound {
    return DraftingRound.draft(this.id, this.drafting.round);
  }

  /** Whether `other` is another stack of its task and repository. */
  besides(other: StackInLine): boolean {
    return (
      !other.id.equals(this.id) &&
      this.taskId !== null &&
      other.taskId?.equals(this.taskId) === true &&
      RepositoryName.same(other.repository, this.repository)
    );
  }
}
