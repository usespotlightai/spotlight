import { fullPoolWaitMs } from '@runners/domain/services/full-pool-wait';

// A 429 counts as the next in a row only while the last wait ended less than this long ago.
const STREAK_GAP_MS = 60_000;

// How a push pool answered 429 to a call.
export interface FullAnswer {
  readonly calledAt: Date;
  readonly answeredAt: Date;
  readonly retryAfterMs: number | null;
}

// Until when Spotlight leaves a push pool alone after its provision URL answered 429. A call made before the last 429 came counts as made together with the call that got it.
export class FullPoolHold {
  private constructor(
    private readonly lastAnsweredAt: Date,
    private readonly until: Date,
    private readonly streak: number,
  ) {}

  static first({ answeredAt, retryAfterMs }: FullAnswer): FullPoolHold {
    return new FullPoolHold(
      answeredAt,
      waitedFrom(answeredAt, retryAfterMs, 1),
      1,
    );
  }

  // The longest wait holds. The 429s of calls made together count as one.
  after(answer: FullAnswer): FullPoolHold {
    const streak = this.streakWith(answer);
    const until = waitedFrom(answer.answeredAt, answer.retryAfterMs, streak);

    return new FullPoolHold(
      answer.answeredAt,
      until > this.until ? until : this.until,
      streak,
    );
  }

  holdsAt(now: Date): boolean {
    return now < this.until;
  }

  // The pool had room when it took the work of a call made then. That tells nothing about a 429 that came after the call was made.
  isOverOnceAccepted(calledAt: Date): boolean {
    return !this.isTogetherWith(calledAt);
  }

  private streakWith({ calledAt, answeredAt }: FullAnswer): number {
    if (this.isTogetherWith(calledAt)) {
      return this.streak;
    }

    return answeredAt.getTime() - this.until.getTime() < STREAK_GAP_MS
      ? this.streak + 1
      : 1;
  }

  private isTogetherWith(calledAt: Date): boolean {
    return calledAt < this.lastAnsweredAt;
  }
}

const waitedFrom = (
  answeredAt: Date,
  retryAfterMs: number | null,
  streak: number,
): Date =>
  new Date(answeredAt.getTime() + fullPoolWaitMs(retryAfterMs, streak));
