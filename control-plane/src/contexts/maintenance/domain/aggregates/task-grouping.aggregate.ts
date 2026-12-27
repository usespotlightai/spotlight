import {
  ESTIMATED,
  type SessionCharge,
} from '@maintenance/domain/aggregates/grouping-spend.aggregate';
import { InvalidTaskGroupingError } from '@maintenance/domain/exceptions/invalid-task-grouping.error';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { HasPendingJob } from '@shared-kernel/domain/has-pending-job';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PendingJob } from '@shared-kernel/domain/value-objects/pending-job.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

interface GroupingFields {
  readonly taskId: TaskId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly lineId: LineId;
  readonly round: number;
  // Whether a person or a pull request decided the task. Without that, the grouping began when the task finished, and it has one round.
  readonly decided: boolean;
  readonly pending: boolean;
  readonly job: PendingJob;
  readonly version: number;
}

// What a session that ended cost, to settle against the month it was put aside in.
interface SettledSession {
  readonly session: string;
  readonly charge: SessionCharge;
}

interface GroupedTask {
  readonly taskId: TaskId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly lineId: LineId;
}

export class TaskGrouping implements HasPendingJob<TaskGrouping> {
  private constructor(
    private readonly s: GroupingFields,
    readonly settled: SettledSession | null = null,
  ) {}

  static decided(input: GroupedTask): TaskGrouping {
    return TaskGrouping.first(input, true);
  }

  // Its task finished without a pull request, and nobody decided it.
  static finished(input: GroupedTask): TaskGrouping {
    return TaskGrouping.first(input, false);
  }

  private static first(input: GroupedTask, decided: boolean): TaskGrouping {
    return new TaskGrouping({
      ...input,
      round: 1,
      decided,
      pending: true,
      job: PendingJob.fresh(),
      version: 0,
    });
  }

  static rehydrate(fields: GroupingFields): TaskGrouping {
    if (
      fields.version < 0 ||
      !Number.isInteger(fields.round) ||
      fields.round < 1
    ) {
      throw new InconsistentStateError(
        'task grouping',
        'has a negative version or no round',
      );
    }

    return new TaskGrouping(fields);
  }

  get taskId(): TaskId {
    return this.s.taskId;
  }

  get workspaceId(): WorkspaceId {
    return this.s.workspaceId;
  }

  get teamId(): TeamId {
    return this.s.teamId;
  }

  get lineId(): LineId {
    return this.s.lineId;
  }

  get round(): number {
    return this.s.round;
  }

  get session(): string {
    return `${this.s.taskId.value}:${this.s.round}`;
  }

  get isDecided(): boolean {
    return this.s.decided;
  }

  get pending(): boolean {
    return this.s.pending;
  }

  get job(): PendingJob {
    return this.s.job;
  }

  get version(): number {
    return this.s.version;
  }

  get hasPendingJob(): boolean {
    return this.s.pending;
  }

  get jobExhausted(): boolean {
    return this.s.job.exhausted;
  }

  isDue(now: Date): boolean {
    return this.s.pending && this.s.job.isDue(now);
  }

  decidedAgain(): TaskGrouping {
    if (this.s.pending) {
      return this.s.decided ? this : this.with({ decided: true });
    }

    return this.with({
      round: this.s.round + 1,
      decided: true,
      pending: true,
      job: PendingJob.fresh(),
    });
  }

  leaseJob(now: Date): TaskGrouping {
    if (!this.isDue(now) || this.s.job.exhausted) {
      throw new InvalidTaskGroupingError('is not due yet');
    }

    return this.with({ job: this.s.job.lease(now) });
  }

  grouped(charge: SessionCharge = ESTIMATED): TaskGrouping {
    return new TaskGrouping(
      { ...this.s, pending: false, job: PendingJob.fresh() },
      { session: this.session, charge },
    );
  }

  // Some corrections are still open, as those that came after the session was asked: they are sorted in a round of their own. Only a round that sorted something is followed by another, so that the rounds end.
  groupedInPart(sorted: number, charge: SessionCharge): TaskGrouping {
    if (!this.s.pending) {
      throw new InvalidTaskGroupingError('that ended has no next round');
    }

    if (!this.s.decided) {
      throw new InvalidTaskGroupingError(
        'has no next round before its task is decided',
      );
    }

    if (sorted < 1) {
      throw new InvalidTaskGroupingError(
        'has no next round after one that sorted nothing',
      );
    }

    return new TaskGrouping(
      { ...this.s, round: this.s.round + 1, job: PendingJob.fresh() },
      { session: this.session, charge },
    );
  }

  heldUntil(at: Date): TaskGrouping {
    return this.with({ job: PendingJob.fresh().scheduleRetryAt(at) });
  }

  wake(round: number, now: Date): TaskGrouping {
    if (round !== this.s.round || !this.s.pending) {
      return this;
    }

    const job = this.s.job.wake(now);

    return job === this.s.job ? this : this.with({ job });
  }

  mayWaitAgain(now: Date): boolean {
    return !this.s.job.wait(now).exhausted;
  }

  waitJob(now: Date): TaskGrouping {
    return this.s.pending ? this.with({ job: this.s.job.wait(now) }) : this;
  }

  scheduleRetry(now: Date): TaskGrouping {
    return this.with({ job: this.s.job.scheduleRetry(now) });
  }

  deadLetter(): TaskGrouping {
    return this.grouped();
  }

  private with(change: Partial<GroupingFields>): TaskGrouping {
    return new TaskGrouping({ ...this.s, ...change });
  }
}
