import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class NoStackWithoutCheckoutsError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor() {
    super(
      'This run has no repositories checked out, so there’s no change stack to review.',
    );
    this.name = 'NoStackWithoutCheckoutsError';
  }
}
