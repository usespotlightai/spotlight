import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class ReplayCheckReplacedError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(id: string) {
    super(
      `A later push of the pull request replaced replay check ${id} at the same time. Please try again.`,
    );
    this.name = 'ReplayCheckReplacedError';
  }
}
