import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

const why = (expected: number, current: number): string =>
  expected < current
    ? 'It has moved since then'
    : 'The task has not reached that revision yet. Take `revision` from the task as Spotlight answers it';

export class StaleTaskRevisionError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(id: string, expected: number, current: number) {
    super(
      `Task ${id} was not moved. The move was based on revision ${expected}, and the task is at revision ${current}. ${why(expected, current)}. Read the task again and send its current revision.`,
    );
    this.name = 'StaleTaskRevisionError';
  }
}
