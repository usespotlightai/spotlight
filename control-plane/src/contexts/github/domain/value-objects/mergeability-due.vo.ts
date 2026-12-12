const FIRST_WAIT_MS = 30_000;

const LONGEST_WAIT_MS = 30 * 60_000;

// GitHub computes mergeability lazily: a pull request it still answers null for is asked again after a wait that doubles, and left once these reads all came back null.
const MOST_READS = 8;

// When Spotlight next asks GitHub whether an open pull request merges, how many reads came back unknown, and whether its base moved since its head was pushed (#1351).
export class MergeabilityDue {
  private constructor(
    readonly at: Date,
    readonly unknownReads: number,
    readonly afterBaseMoved: boolean,
  ) {}

  static afterPush(at: Date): MergeabilityDue {
    return new MergeabilityDue(at, 0, false);
  }

  static afterBaseMoved(at: Date): MergeabilityDue {
    return new MergeabilityDue(at, 0, true);
  }

  static rehydrate(input: {
    at: Date;
    unknownReads: number;
    afterBaseMoved: boolean;
  }): MergeabilityDue {
    return new MergeabilityDue(
      input.at,
      input.unknownReads,
      input.afterBaseMoved,
    );
  }

  // GitHub answered null: ask again later, or not at all once the reads ran out.
  unknownAt(now: Date): MergeabilityDue | null {
    const reads = this.unknownReads + 1;

    if (reads >= MOST_READS) {
      return null;
    }

    const waitMs = Math.min(FIRST_WAIT_MS * 2 ** (reads - 1), LONGEST_WAIT_MS);

    return new MergeabilityDue(
      new Date(now.getTime() + waitMs),
      reads,
      this.afterBaseMoved,
    );
  }

  // GitHub's allowance for background work is spent until it resets: ask then, without counting a read.
  heldUntil(resetsAt: Date): MergeabilityDue {
    return new MergeabilityDue(
      resetsAt,
      this.unknownReads,
      this.afterBaseMoved,
    );
  }

  // The same ask: a push, a base move or a reopening since asks anew, so an answer to this one is stale.
  sameAs(other: MergeabilityDue | null): boolean {
    return (
      other !== null &&
      other.at.getTime() === this.at.getTime() &&
      other.unknownReads === this.unknownReads &&
      other.afterBaseMoved === this.afterBaseMoved
    );
  }

  isDueBy(now: Date): boolean {
    return this.at.getTime() <= now.getTime();
  }
}
