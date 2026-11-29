import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class InvalidTaskGroupingError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(reason: string) {
    super(`A task grouping ${reason}.`);
    this.name = 'InvalidTaskGroupingError';
  }
}
