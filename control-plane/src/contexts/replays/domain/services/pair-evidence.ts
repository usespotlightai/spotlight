import { InvalidJudgeReasonError } from '@replays/domain/exceptions/invalid-judge-reason.error';
import {
  type AcceptedChange,
  type ChangeReference,
  type JudgedHunk,
  JudgeEvidence,
} from '@replays/domain/services/judge-evidence';
import type { PairOrder } from '@replays/domain/value-objects/pair-order';
import { PairReason } from '@replays/domain/value-objects/pair-reason.vo';

const A = 'A:';

const B = 'B:';

const REFERENCE = 'reference:';

export interface PairCitedReason {
  readonly text: string;
  readonly hunks: readonly string[];
}

export interface PairedChange {
  readonly hunks: readonly JudgedHunk[];
  readonly hunksLeftOut: number;
}

const evidenceOf = (
  hunks: readonly JudgedHunk[],
  title: string,
  description: string | null,
): JudgeEvidence => JudgeEvidence.of({ title, description, steps: [], hunks });

const labelled = (label: string, evidence: JudgeEvidence): PairedChange => ({
  hunks: evidence.hunks.map((each) => ({ ...each, id: `${label}${each.id}` })),
  hunksLeftOut: evidence.hunksLeftOut,
});

export class PairEvidence {
  private constructor(
    readonly order: PairOrder,
    readonly title: string,
    readonly description: string | null,
    readonly a: PairedChange,
    readonly b: PairedChange,
    readonly reference: ChangeReference | null,
  ) {}

  static of(input: {
    run: readonly JudgedHunk[];
    other: readonly JudgedHunk[];
    order: PairOrder;
    title: string;
    description: string | null;
    reference: AcceptedChange;
  }): PairEvidence {
    const run = evidenceOf(input.run, input.title, input.description);
    const other = evidenceOf(input.other, input.title, input.description);
    const accepted = input.reference;
    const reference = evidenceOf(
      accepted.source === 'accepted-handover'
        ? []
        : accepted.hunks.map((each) => ({
            ...each,
            id: `${REFERENCE}${each.id}`,
          })),
      input.title,
      input.description,
    );
    const [first, second] =
      input.order === 'run-first' ? [run, other] : [other, run];

    return new PairEvidence(
      input.order,
      run.title,
      run.description,
      labelled(A, first),
      labelled(B, second),
      reference.hunks.length > 0 && accepted.source !== 'accepted-handover'
        ? {
            source: accepted.source,
            hunks: reference.hunks,
            hunksLeftOut: reference.hunksLeftOut,
          }
        : null,
    );
  }

  get isEmpty(): boolean {
    return (
      this.a.hunks.length === 0 ||
      this.b.hunks.length === 0 ||
      this.reference === null
    );
  }

  private sideOf(id: string): 'run' | 'other' {
    const inA = this.a.hunks.some((each) => each.id === id);
    const inB = this.b.hunks.some((each) => each.id === id);

    if (!inA && !inB) {
      throw new InvalidJudgeReasonError('can cite only hunks the judge read');
    }

    return inA === (this.order === 'run-first') ? 'run' : 'other';
  }

  reasonOf(cited: PairCitedReason): PairReason {
    const sides = cited.hunks.map((id) => ({ id, side: this.sideOf(id) }));
    const unlabelled = (id: string): string => id.slice(A.length);

    return PairReason.of({
      text: cited.text,
      runHunks: sides
        .filter((each) => each.side === 'run')
        .map((each) => unlabelled(each.id)),
      otherHunks: sides
        .filter((each) => each.side === 'other')
        .map((each) => unlabelled(each.id)),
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
