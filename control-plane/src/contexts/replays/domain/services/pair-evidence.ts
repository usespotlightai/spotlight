import { InvalidJudgeReasonError } from '@replays/domain/exceptions/invalid-judge-reason.error';
import {
  type AcceptedChange,
  type JudgedHunk,
  type JudgedReference,
  type JudgedStep,
  JudgeEvidence,
} from '@replays/domain/services/judge-evidence';
import type { PairOrder } from '@replays/domain/value-objects/pair-order';
import { PairReason } from '@replays/domain/value-objects/pair-reason.vo';

const A = 'A:';

const B = 'B:';

const LABEL_LENGTH = A.length;

export interface PairCitedReason {
  readonly text: string;
  readonly hunks: readonly string[];
  /** The steps of A or B the reason rests on, as `A:12`; only in a pair of notes. */
  readonly steps?: readonly string[];
}

/**
 * What two replays at one station are compared by: their changes, where both changed files and the accepted run did
 * too, or what their notes came to, where neither changed a file and the accepted run handed the task over with a note.
 */
type PairKind = 'changes' | 'notes';

/** Why two replays make no pair the judge can compare. */
type UnpairedShape = 'no-evidence' | 'no-reference' | 'unlike-pair';

type PairShape =
  | { readonly comparable: true; readonly kind: PairKind }
  | { readonly comparable: false; readonly failure: UnpairedShape };

/**
 * Which pair two replays make with what people accepted. A replay that changed files and one that changed none are
 * unlike: no question asks the same of both. Where both are alike but the accepted run is not, there is no reference
 * for them; where neither changed a file and the accepted run did, there is nothing to compare.
 */
export const pairShapeOf = (
  run: { readonly hunks: readonly JudgedHunk[] },
  other: { readonly hunks: readonly JudgedHunk[] },
  reference: AcceptedChange,
): PairShape => {
  const runChanged = run.hunks.length > 0;
  const otherChanged = other.hunks.length > 0;
  const handedOver = reference.source === 'accepted-handover';

  if (runChanged !== otherChanged) {
    return { comparable: false, failure: 'unlike-pair' };
  }
  if (runChanged) {
    return handedOver
      ? { comparable: false, failure: 'no-reference' }
      : { comparable: true, kind: 'changes' };
  }

  return handedOver
    ? { comparable: true, kind: 'notes' }
    : { comparable: false, failure: 'no-evidence' };
};

/** One side of a pair, A or B: its hunks in a pair of changes, its steps in a pair of notes. */
export interface PairedRun {
  readonly hunks: readonly JudgedHunk[];
  readonly hunksLeftOut: number;
  readonly steps: readonly JudgedStep[];
  readonly stepsLeftOut: number;
}

interface PairSource {
  readonly hunks: readonly JudgedHunk[];
  readonly steps: readonly JudgedStep[];
}

const pairedOf = (
  kind: PairKind,
  label: string,
  evidence: JudgeEvidence,
): PairedRun =>
  kind === 'changes'
    ? {
        hunks: evidence.hunks.map((each) => ({
          ...each,
          id: `${label}${each.id}`,
        })),
        hunksLeftOut: evidence.hunksLeftOut,
        steps: [],
        stepsLeftOut: 0,
      }
    : {
        hunks: [],
        hunksLeftOut: 0,
        steps: evidence.steps,
        stepsLeftOut: evidence.stepsLeftOut,
      };

type Side = 'run' | 'other';

export class PairEvidence {
  private constructor(
    readonly kind: PairKind,
    readonly order: PairOrder,
    readonly title: string,
    readonly description: string | null,
    readonly a: PairedRun,
    readonly b: PairedRun,
    readonly reference: JudgedReference | null,
  ) {}

  static of(input: {
    kind: PairKind;
    run: PairSource;
    other: PairSource;
    order: PairOrder;
    title: string;
    description: string | null;
    reference: AcceptedChange;
  }): PairEvidence {
    const evidenceOf = (source: PairSource): JudgeEvidence =>
      JudgeEvidence.of({
        title: input.title,
        description: input.description,
        steps: input.kind === 'notes' ? source.steps : [],
        hunks: input.kind === 'changes' ? source.hunks : [],
      });
    const run = evidenceOf(input.run);
    const other = evidenceOf(input.other);
    const [first, second] =
      input.order === 'run-first' ? [run, other] : [other, run];
    const reference = run.referenceOf(input.reference);
    const fits =
      reference !== null &&
      (reference.source === 'accepted-handover') === (input.kind === 'notes');

    return new PairEvidence(
      input.kind,
      input.order,
      run.title,
      run.description,
      pairedOf(input.kind, A, first),
      pairedOf(input.kind, B, second),
      fits ? reference : null,
    );
  }

  get isEmpty(): boolean {
    const shown = (side: PairedRun): boolean =>
      this.kind === 'changes' ? side.hunks.length > 0 : side.steps.length > 0;

    return !shown(this.a) || !shown(this.b) || this.reference === null;
  }

  private sideOfLabel(label: string): Side {
    return (label === A) === (this.order === 'run-first') ? 'run' : 'other';
  }

  private hunkSide(id: string): Side {
    const inA = this.a.hunks.some((each) => each.id === id);
    const inB = this.b.hunks.some((each) => each.id === id);

    if (!inA && !inB) {
      throw new InvalidJudgeReasonError('can cite only hunks the judge read');
    }

    return this.sideOfLabel(inA ? A : B);
  }

  private stepOf(id: string): { readonly side: Side; readonly index: number } {
    const label = id.slice(0, LABEL_LENGTH);
    const index = Number(id.slice(LABEL_LENGTH));
    const side = label === A ? this.a : label === B ? this.b : null;

    if (
      !side ||
      !Number.isInteger(index) ||
      !side.steps.some((each) => each.index === index)
    ) {
      throw new InvalidJudgeReasonError('can cite only steps the judge read');
    }

    return { side: this.sideOfLabel(label), index };
  }

  reasonOf(cited: PairCitedReason): PairReason {
    const hunks = cited.hunks.map((id) => ({
      id: id.slice(LABEL_LENGTH),
      side: this.hunkSide(id),
    }));
    const steps = (cited.steps ?? []).map((id) => this.stepOf(id));
    const on = <T extends { readonly side: Side }>(
      cited: readonly T[],
      side: Side,
    ): T[] => cited.filter((each) => each.side === side);

    return PairReason.of({
      text: cited.text,
      runHunks: on(hunks, 'run').map((each) => each.id),
      otherHunks: on(hunks, 'other').map((each) => each.id),
      runSteps: on(steps, 'run').map((each) => each.index),
      otherSteps: on(steps, 'other').map((each) => each.index),
    });
  }

  groundedReasons(cited: readonly PairCitedReason[]): PairReason[] {
    return cited.flatMap((each) => {
      try {
        return [this.reasonOf(each)];
      } catch (error) {
        if (error instanceof InvalidJudgeReasonError) {
          return [];
        }
        throw error;
      }
    });
  }
}
