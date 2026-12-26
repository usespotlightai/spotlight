import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class TaskBlockingCycleError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(blocker: string) {
    super(
      `${blocker} already depends on this task. Two tasks can’t block each other.`,
    );
    this.name = 'TaskBlockingCycleError';
  }
}
