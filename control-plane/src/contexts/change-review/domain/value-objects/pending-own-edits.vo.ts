import { itemAt } from '@shared-kernel/domain/item-at';

const MOST_SENT = 5;

// Spotlight's own edits of a comment that GitHub took and Spotlight has not heard of yet, oldest first, and whether GitHub refused the one after them for good.
export class PendingOwnEdits {
  private constructor(
    readonly sent: readonly string[],
    readonly lastRefused: boolean,
  ) {}

  static none(): PendingOwnEdits {
    return new PendingOwnEdits([], false);
  }

  static rehydrate(input: {
    sent: readonly string[];
    lastRefused: boolean;
  }): PendingOwnEdits {
    return new PendingOwnEdits([...input.sent], input.lastRefused);
  }

  sending(body: string): PendingOwnEdits {
    return new PendingOwnEdits(
      [...this.without(body), body].slice(-MOST_SENT),
      false,
    );
  }

  refused(): PendingOwnEdits {
    return new PendingOwnEdits(this.sent, true);
  }

  includes(body: string): boolean {
    return this.sent.includes(body);
  }

  cameBack(body: string): PendingOwnEdits {
    return new PendingOwnEdits(this.without(body), this.lastRefused);
  }

  // Someone else's edit replaced the refused words on GitHub, or says the same.
  overtaken(): PendingOwnEdits {
    return new PendingOwnEdits(this.sent, false);
  }

  isLast(body: string): boolean {
    return (
      !this.lastRefused && itemAt(this.sent, this.sent.length - 1) === body
    );
  }

  private without(body: string): readonly string[] {
    return this.sent.filter((each) => each !== body);
  }
}
