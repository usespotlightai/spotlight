import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { RefUpdate } from '@work/domain/value-objects/ref-update.vo';

const KEPT_MS = 10 * 60_000;

/** One ref of a push, from the commit it stands at to the commit the push gives it. */
export interface PushedRef {
  readonly runId: RunId;
  readonly repository: Repository;
  readonly update: Pick<RefUpdate, 'ref' | 'from' | 'to'>;
}

interface Given {
  readonly pushed: PushedRef;
  readonly taskId: TaskId;
  // Why the push is blocked, or null when it may go on.
  readonly denial: string | null;
  // The team's hooks as they stood when they were asked.
  readonly hooks: string;
  // A hook failed, so the answer holds for the push that waits for it and for no later one.
  readonly once: boolean;
  readonly at: Date;
}

/** What the hooks of a team said to a push onto a branch with an open pull request. */
export class PushAnswer {
  private constructor(
    readonly pushed: PushedRef,
    readonly taskId: TaskId,
    readonly denial: string | null,
    readonly hooks: string,
    readonly once: boolean,
    readonly at: Date,
  ) {}

  static given(input: Given): PushAnswer {
    return new PushAnswer(
      input.pushed,
      input.taskId,
      input.denial,
      input.hooks,
      input.once,
      input.at,
    );
  }

  static rehydrate(input: Given): PushAnswer {
    return PushAnswer.given(input);
  }

  /** The time at or before which an answer no longer counts. */
  static outdatedBefore(now: Date): Date {
    return new Date(now.getTime() - KEPT_MS);
  }

  /** Whether it still answers for the push: not for long, and only while the hooks are the ones that were asked. */
  countsFor(hooks: string, now: Date): boolean {
    return (
      this.hooks === hooks &&
      this.at.getTime() > PushAnswer.outdatedBefore(now).getTime()
    );
  }
}
