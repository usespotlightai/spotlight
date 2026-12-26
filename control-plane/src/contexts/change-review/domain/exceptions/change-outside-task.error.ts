import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class ChangeOutsideTaskError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor() {
    super(
      'This change isn’t part of this task. Reload the page and submit again.',
    );
    this.name = 'ChangeOutsideTaskError';
  }
}
