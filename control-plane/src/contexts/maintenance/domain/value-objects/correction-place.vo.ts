import { InvalidCorrectionError } from '@maintenance/domain/exceptions/invalid-correction.error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';

export interface LineSpan {
  readonly start: number;
  readonly end: number;
}

export class CorrectionPlace {
  private constructor(
    readonly repository: Repository,
    readonly path: string | null,
    readonly lines: LineSpan | null,
  ) {}

  static of(input: {
    repository: Repository;
    path?: string | null;
    lines?: LineSpan | null;
  }): CorrectionPlace {
    const trimmed = input.path?.trim();
    const path = nonEmpty(trimmed) ? trimmed : null;
    const lines = input.lines ?? null;

    if (lines && path === null) {
      throw new InvalidCorrectionError('names lines only within a path');
    }

    if (
      lines &&
      (!Number.isInteger(lines.start) ||
        !Number.isInteger(lines.end) ||
        lines.start < 1 ||
        lines.end < lines.start)
    ) {
      throw new InvalidCorrectionError(
        'names lines from a first line to a later one',
      );
    }

    return new CorrectionPlace(input.repository, path, lines);
  }
}
