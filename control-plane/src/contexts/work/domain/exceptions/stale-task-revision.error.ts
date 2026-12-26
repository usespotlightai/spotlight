import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

const why = (expected: number, current: number): string =>
  expected < current
    ? 'The task has moved since then'
    : 'This revision doesn’t exist yet. Use the `revision` returned by Spotlight';

export class StaleTaskRevisionError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(id: string, expected: number, current: number) {
    super(
      `Couldn’t move task ${id}. The request used revision ${expected}, but the current revision is ${current}. ${why(expected, current)}. Reload the task and submit its current revision.`,
    );
    this.name = 'StaleTaskRevisionError';
  }
}
