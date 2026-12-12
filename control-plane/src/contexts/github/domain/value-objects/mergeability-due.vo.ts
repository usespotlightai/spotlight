const FIRST_WAIT_MS = 30_000;

const LONGEST_WAIT_MS = 30 * 60_000;

// GitHub computes mergeability lazily: a pull request it still answers null for is asked again after a wait that doubles, and left once these reads all came back null.
const MOST_READS = 8;

// GitHub's push activity can lag a fresh push: a conflict waits this many unknown reads for it (about 3.5 minutes), then its cause counts as the head's own. Fewer than MOST_READS, so the wait always ends in an answer.
const ACTIVITY_WAITS = 3;

// When Spotlight next asks GitHub whether an open pull request merges into its base, and how many reads came back unknown so far.
export class MergeabilityDue {
  private constructor(
    readonly at: Date,
    readonly unknownReads: number,
  ) {}

  static at(at: Date): MergeabilityDue {
    return new MergeabilityDue(at, 0);
  }

  static rehydrate(input: { at: Date; unknownReads: number }): MergeabilityDue {
    return new MergeabilityDue(input.at, input.unknownReads);
  }

  // GitHub answered null: ask again later, or not at all once the reads ran out.
  unknownAt(now: Date): MergeabilityDue | null {
    const reads = this.unknownReads + 1;

    if (reads >= MOST_READS) {
      return null;
    }

    const waitMs = Math.min(FIRST_WAIT_MS * 2 ** (reads - 1), LONGEST_WAIT_MS);

    return new MergeabilityDue(new Date(now.getTime() + waitMs), reads);
  }

  // GitHub's allowance for background work is spent until it resets: ask then, without counting a read.
  heldUntil(resetsAt: Date): MergeabilityDue {
    return new MergeabilityDue(resetsAt, this.unknownReads);
  }

  // The same ask: a push, a base move or a reopening since asks anew, so an answer to this one is stale.
  sameAs(other: MergeabilityDue | null): boolean {
    return (
      other !== null &&
      other.at.getTime() === this.at.getTime() &&
      other.unknownReads === this.unknownReads
    );
  }

  // Whether a conflict read at this ask still waits for GitHub's push activity to say what caused it.
  waitsForActivity(): boolean {
    return this.unknownReads < ACTIVITY_WAITS;
  }

  isDueBy(now: Date): boolean {
    return this.at.getTime() <= now.getTime();
  }
}
