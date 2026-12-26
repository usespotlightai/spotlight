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
  readonly pending: boolean;
  readonly job: PendingJob;
  readonly version: number;
}

// What a session that ended cost, to settle against the month it was put aside in.
interface SettledSession {
  readonly session: string;
  readonly charge: SessionCharge;
}

const sessionOf = ({ taskId, round }: GroupingFields): string =>
  `${taskId.value}:${round}`;

export class TaskGrouping implements HasPendingJob<TaskGrouping> {
  private constructor(
    private readonly s: GroupingFields,
    readonly settled: SettledSession | null = null,
  ) {}

  static decided(input: {
    taskId: TaskId;
    workspaceId: WorkspaceId;
    teamId: TeamId;
    lineId: LineId;
  }): TaskGrouping {
    return new TaskGrouping({
      ...input,
      round: 1,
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
    return sessionOf(this.s);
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
    return this.s.pending
      ? this
      : this.with({
          round: this.s.round + 1,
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

  // The session said nothing of some corrections, as of those that came after it was asked: they are sorted in a round of their own.
  groupedInPart(charge: SessionCharge): TaskGrouping {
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
