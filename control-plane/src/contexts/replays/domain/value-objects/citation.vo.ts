import { InvalidJudgeReasonError } from '@replays/domain/exceptions/invalid-judge-reason.error';

const CITATION_KINDS = ['step', 'hunk'] as const;

export type CitationKind = (typeof CITATION_KINDS)[number];

export class Citation {
  private constructor(
    readonly kind: CitationKind,
    readonly step: number | null,
    readonly hunk: string | null,
  ) {}

  static ofStep(index: number): Citation {
    if (!Number.isInteger(index) || index < 0) {
      throw new InvalidJudgeReasonError(
        'must cite a step by its journal position',
      );
    }

    return new Citation('step', index, null);
  }

  static ofHunk(id: string): Citation {
    if (!id.trim()) {
      throw new InvalidJudgeReasonError('must cite a hunk by its id');
    }

    return new Citation('hunk', null, id.trim());
  }

  equals(other: Citation): boolean {
    return (
      this.kind === other.kind &&
      this.step === other.step &&
      this.hunk === other.hunk
    );
  }
}
