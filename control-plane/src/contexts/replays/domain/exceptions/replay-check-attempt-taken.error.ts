import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class ReplayCheckAttemptTakenError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(attempt: number) {
    super(
      `Another check started for this change as attempt ${attempt}. Try again.`,
    );
    this.name = 'ReplayCheckAttemptTakenError';
  }
}
