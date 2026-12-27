import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class LastOwnerError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor() {
    super(
      'A workspace needs at least one owner. Make someone else an owner first.',
    );
    this.name = 'LastOwnerError';
  }
}
