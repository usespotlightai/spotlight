import { provisionHoldMs } from '@runners/domain/services/provision-hold-time';

// A 429 counts as the next in a row only while the last wait ended less than this long ago.
const STREAK_GAP_MS = 60_000;

// A 429 to a provision call: when Spotlight made the call, when the 429 came, and its Retry-After.
export interface HoldAnswer {
  readonly calledAt: Date;
  readonly answeredAt: Date;
  readonly retryAfterMs: number | null;
}

// Until when Spotlight makes no provision call after a 429: none to the push pool when the 429 says that it is full, or none for one image when it says that the pool is not ready for that image. A call made before the last 429 came counts as made together with the call that got it.
export class ProvisionHold {
  private constructor(
    private readonly lastAnsweredAt: Date,
    private readonly until: Date,
    private readonly streak: number,
  ) {}

  static first({ answeredAt, retryAfterMs }: HoldAnswer): ProvisionHold {
    return new ProvisionHold(
      answeredAt,
      waitedFrom(answeredAt, retryAfterMs, 1),
      1,
    );
  }

  // The longest wait holds. The 429s of calls made together count as one.
  after(answer: HoldAnswer): ProvisionHold {
    const streak = this.streakWith(answer);
    const until = waitedFrom(answer.answeredAt, answer.retryAfterMs, streak);

    return new ProvisionHold(
      answer.answeredAt,
      until > this.until ? until : this.until,
      streak,
    );
  }

  holdsAt(now: Date): boolean {
    return now < this.until;
  }

  // How many pieces of work may ask again now: none while the hold lasts, then one at a time until the pool takes one. Null once a minute passed since: the hold is forgotten, and any number may ask.
  roomAt(now: Date): number | null {
    if (this.holdsAt(now)) {
      return 0;
    }

    return this.isRecentAt(now) ? 1 : null;
  }

  // The pool had room when it took the work of a call made then. That tells nothing about a 429 that came after the call was made.
  isOverOnceAccepted(calledAt: Date): boolean {
    return !this.isTogetherWith(calledAt);
  }

  private streakWith({ calledAt, answeredAt }: HoldAnswer): number {
    if (this.isTogetherWith(calledAt)) {
      return this.streak;
    }

    return this.isRecentAt(answeredAt) ? this.streak + 1 : 1;
  }

  private isRecentAt(at: Date): boolean {
    return at.getTime() - this.until.getTime() < STREAK_GAP_MS;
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
  new Date(answeredAt.getTime() + provisionHoldMs(retryAfterMs, streak));
