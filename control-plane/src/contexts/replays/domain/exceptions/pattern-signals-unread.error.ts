import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

// The runs of a pattern search could not be scored on its signal now; picking waits for them.
export class PatternSignalsUnreadError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(readonly searchId: string) {
    super(
      `Search ${searchId} cannot pick yet: its replay runs could not be scored on the pattern's signal.`,
    );
    this.name = 'PatternSignalsUnreadError';
  }
}
