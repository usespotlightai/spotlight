import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class MixedWorkingCopyStoresError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor() {
    super(
      'The lines that name these repositories keep their working copies in different stores, so one chat cannot read them all. Please give the lines one store, or choose fewer repositories.',
    );
    this.name = 'MixedWorkingCopyStoresError';
  }
}
