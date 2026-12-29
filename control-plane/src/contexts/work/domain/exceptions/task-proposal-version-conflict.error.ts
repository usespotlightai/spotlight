import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class TaskProposalVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(taskId: string) {
    super(
      `The proposals for task ${taskId} have changed. Reload and try again.`,
    );
    this.name = 'TaskProposalVersionConflictError';
  }
}
