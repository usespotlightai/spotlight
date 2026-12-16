import { InvalidReplayError } from '@replays/domain/exceptions/invalid-replay.error';
import { itemAt } from '@shared-kernel/domain/item-at';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

const PAIR_OUTCOMES = ['win', 'loss', 'tie'] as const;

export type PairOutcome = (typeof PAIR_OUTCOMES)[number];

const UNPAIRED_BECAUSE = [
  'unavailable',
  'no-reference',
  'unlike-pair',
  'no-evidence',
  'request-failed',
  'insufficient-credits',
  'unreadable',
  'ungrounded',
  'errored',
  'interrupted',
  'stopped-before-judging',
  'judge-changed',
  'other-rubric',
] as const;

export type Unpaired = (typeof UNPAIRED_BECAUSE)[number];

const unpairedOf = (why: string): Unpaired => {
  const known = UNPAIRED_BECAUSE.find((each) => each === why);

  if (!known) {
    throw new InvalidReplayError(
      `side-by-side judging failed with unknown code ${why}`,
    );
  }

  return known;
};

const isOutcome = (raw: string): raw is PairOutcome =>
  (PAIR_OUTCOMES as readonly string[]).includes(raw);

const PASSES = 2;

interface PairReason {
  readonly text: string;
  readonly ownHunks: readonly string[];
  readonly theirHunks: readonly string[];
  /** The steps of this replay the reason rests on, in a pair of notes. */
  readonly ownSteps: readonly number[];
  readonly theirSteps: readonly number[];
}

/** A reason as written, where one written before pairs of notes holds no steps. */
type WrittenReason = Omit<PairReason, 'ownSteps' | 'theirSteps'> &
  Partial<Pick<PairReason, 'ownSteps' | 'theirSteps'>>;

export interface PairPass {
  readonly ownShownFirst: boolean;
  readonly outcome: PairOutcome;
  readonly reasons: readonly PairReason[];
}

interface WrittenPass {
  readonly ownShownFirst: boolean;
  readonly outcome: string;
  readonly reasons: readonly WrittenReason[];
}

interface ReadPass {
  readonly ownShownFirst: boolean;
  readonly outcome: string;
  readonly reasons: readonly PairReason[];
}

const isPass = (pass: ReadPass): pass is PairPass => isOutcome(pass.outcome);

export class PairVerdict {
  private constructor(
    readonly outcome: PairOutcome,
    readonly model: string,
    readonly passes: readonly PairPass[],
  ) {}

  static of(input: {
    outcome: string;
    model: string;
    passes: readonly WrittenPass[];
  }): PairVerdict {
    const outcome = input.outcome;
    const passes = input.passes.map((each): ReadPass => ({
      ownShownFirst: each.ownShownFirst,
      outcome: each.outcome,
      reasons: each.reasons.map((reason) => ({
        text: reason.text,
        ownHunks: [...reason.ownHunks],
        theirHunks: [...reason.theirHunks],
        ownSteps: [...(reason.ownSteps ?? [])],
        theirSteps: [...(reason.theirSteps ?? [])],
      })),
    }));

    if (!isOutcome(outcome) || !passes.every(isPass)) {
      throw new InvalidReplayError(
        `side-by-side verdict must be a win, loss or tie, not ${[outcome, ...passes.map((each) => each.outcome)].join(', ')}`,
      );
    }

    const first = itemAt(passes, 0);
    const second = itemAt(passes, 1);

    if (
      first === undefined ||
      second === undefined ||
      passes.length !== PASSES ||
      first.ownShownFirst === second.ownShownFirst ||
      outcome !== (first.outcome === second.outcome ? first.outcome : 'tie')
    ) {
      throw new InvalidReplayError(
        'side-by-side verdict must be a tie when its two passes disagree',
      );
    }

    return new PairVerdict(outcome, input.model, passes);
  }

  equals(other: PairVerdict): boolean {
    return (
      this.outcome === other.outcome &&
      this.model === other.model &&
      JSON.stringify(this.passes) === JSON.stringify(other.passes)
    );
  }
}

export class EntryPairing {
  private constructor(
    readonly otherRunId: RunId,
    readonly verdict: PairVerdict | null,
    readonly unpaired: Unpaired | null,
  ) {}

  static requested(otherRunId: RunId): EntryPairing {
    return new EntryPairing(otherRunId, null, null);
  }

  static rehydrate(input: {
    otherRunId: RunId;
    verdict: PairVerdict | null;
    unpaired: string | null;
  }): EntryPairing {
    if (input.verdict !== null && input.unpaired !== null) {
      throw new InvalidReplayError(
        'entry cannot be both compared side by side and not',
      );
    }

    return new EntryPairing(
      input.otherRunId,
      input.verdict,
      input.unpaired === null ? null : unpairedOf(input.unpaired),
    );
  }

  get pending(): boolean {
    return this.verdict === null && this.unpaired === null;
  }

  isAgainst(run: RunId): boolean {
    return this.otherRunId.equals(run);
  }

  judged(verdict: PairVerdict): EntryPairing {
    return this.pending
      ? new EntryPairing(this.otherRunId, verdict, null)
      : this;
  }

  failed(why: Unpaired): EntryPairing {
    return this.pending ? new EntryPairing(this.otherRunId, null, why) : this;
  }

  equals(other: EntryPairing): boolean {
    return (
      this.otherRunId.equals(other.otherRunId) &&
      this.unpaired === other.unpaired &&
      (this.verdict === null
        ? other.verdict === null
        : other.verdict !== null && this.verdict.equals(other.verdict))
    );
  }
}
