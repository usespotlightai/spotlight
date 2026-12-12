import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { PullRequestTitle } from '@work/domain/value-objects/pull-request-title.vo';

// GitHub's limit resets within the hour; a reset said to be later than a day is not believed.
const LONGEST_WAIT_MS = 24 * 60 * 60_000;

// A limit GitHub keeps past this many resets is no limit Spotlight waits out.
const MOST_TRIES = 6;

// A reset already past, or not believed, is waited out for a minute, as GitHub asks.
const SHORTEST_WAIT_MS = 60_000;

const untilOf = (resetsAt: Date, now: Date): Date =>
  resetsAt.getTime() > now.getTime() &&
  resetsAt.getTime() - now.getTime() <= LONGEST_WAIT_MS
    ? resetsAt
    : new Date(now.getTime() + SHORTEST_WAIT_MS);

/** A pull request GitHub's API limit kept a run from opening: Spotlight opens it itself once the limit resets, so no person is asked to. */
export class PullRequestOpeningHold {
  private constructor(
    readonly taskId: TaskId,
    readonly repository: Repository,
    readonly runId: RunId,
    readonly stationId: StationId,
    readonly title: PullRequestTitle,
    readonly body: string,
    readonly until: Date,
    readonly tries: number,
  ) {}

  static placed(input: {
    readonly taskId: TaskId;
    readonly repository: Repository;
    readonly runId: RunId;
    readonly stationId: StationId;
    readonly title: PullRequestTitle;
    readonly body: string;
    readonly resetsAt: Date;
    readonly now: Date;
  }): PullRequestOpeningHold {
    return new PullRequestOpeningHold(
      input.taskId,
      input.repository,
      input.runId,
      input.stationId,
      input.title,
      input.body,
      untilOf(input.resetsAt, input.now),
      0,
    );
  }

  static rehydrate(input: {
    readonly taskId: TaskId;
    readonly repository: Repository;
    readonly runId: RunId;
    readonly stationId: StationId;
    readonly title: PullRequestTitle;
    readonly body: string;
    readonly until: Date;
    readonly tries: number;
  }): PullRequestOpeningHold {
    return new PullRequestOpeningHold(
      input.taskId,
      input.repository,
      input.runId,
      input.stationId,
      input.title,
      input.body,
      input.until,
      input.tries,
    );
  }

  dueAt(now: Date): boolean {
    return now.getTime() >= this.until.getTime();
  }

  /** GitHub refused it again when it was due: held until the next reset, or null once Spotlight stops waiting. */
  heldAgain(resetsAt: Date, now: Date): PullRequestOpeningHold | null {
    const tries = this.tries + 1;

    return tries >= MOST_TRIES
      ? null
      : new PullRequestOpeningHold(
          this.taskId,
          this.repository,
          this.runId,
          this.stationId,
          this.title,
          this.body,
          untilOf(resetsAt, now),
          tries,
        );
  }
}
