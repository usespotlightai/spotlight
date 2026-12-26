import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class MixedWorkingCopyStoresError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor() {
    super(
      'No single line includes all selected repositories, and the lines use different working copy stores. Configure the same store across lines or select fewer repositories.',
    );
    this.name = 'MixedWorkingCopyStoresError';
  }
}
