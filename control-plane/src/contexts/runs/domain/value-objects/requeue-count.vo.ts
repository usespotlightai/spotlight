import { RunFailure } from '@runs/domain/value-objects/run-failure.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';

const UNANSWERED = RunFailure.of('start-gate-unanswered').retry;

export class RequeueCount {
  private constructor(
    readonly count: number,
    readonly claimableFrom: Date | null,
  ) {}

  static none(): RequeueCount {
    return new RequeueCount(0, null);
  }

  static rehydrate(count: number, claimableFrom: Date | null): RequeueCount {
    if (!Number.isInteger(count) || count < 0) {
      throw new InconsistentStateError(
        'run',
        `has been requeued an impossible number of times (${count})`,
      );
    }

    return new RequeueCount(count, claimableFrom);
  }

  claimableAt(now: Date): boolean {
    return (
      this.claimableFrom === null ||
      this.claimableFrom.getTime() <= now.getTime()
    );
  }

  // Held off the queue until a time, such as when a harness usage limit resets. The hold is not a requeue for want of an answer, so the count stays as it is.
  heldUntil(until: Date): RequeueCount {
    return new RequeueCount(this.count, until);
  }

  requeuedAt(now: Date): RequeueCount {
    const count = this.count + 1;

    return new RequeueCount(count, UNANSWERED.nextAttemptAt(count, now) ?? now);
  }

  get exhausted(): boolean {
    return UNANSWERED.exhaustedAfter(this.count);
  }

  equals(other: RequeueCount): boolean {
    return (
      this.count === other.count &&
      (this.claimableFrom?.getTime() ?? null) ===
        (other.claimableFrom?.getTime() ?? null)
    );
  }
}
