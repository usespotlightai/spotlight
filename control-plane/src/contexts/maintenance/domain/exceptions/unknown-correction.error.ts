import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class UnknownCorrectionError extends DomainError {
  readonly kind = 'not-found' as const;

  constructor(correctionId: string) {
    super(`No correction ${correctionId} on this team.`);
    this.name = 'UnknownCorrectionError';
  }
}
