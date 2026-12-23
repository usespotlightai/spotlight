import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class MixedWorkingCopyStoresError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor() {
    super(
      'No line has all these repositories, and their lines keep their working copies in different stores. Please give the lines one store, or choose fewer repositories.',
    );
    this.name = 'MixedWorkingCopyStoresError';
  }
}
