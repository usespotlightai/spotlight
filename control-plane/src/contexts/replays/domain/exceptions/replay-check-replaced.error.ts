import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class ReplayCheckReplacedError extends DomainError {
  readonly kind = 'conflict' as const;

  // Null where the push that asks has no check yet.
  constructor(id: string | null) {
    super(
      id === null
        ? 'Another push of the pull request asked for a replay check at the same time. Please try again.'
        : `A later push of the pull request replaced replay check ${id} at the same time. Please try again.`,
    );
    this.name = 'ReplayCheckReplacedError';
  }
}
