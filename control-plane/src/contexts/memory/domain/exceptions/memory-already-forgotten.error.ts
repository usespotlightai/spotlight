import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class MemoryAlreadyForgottenError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(readonly revisionId: string) {
    super(`Memory ${revisionId} is already forgotten.`);
    this.name = 'MemoryAlreadyForgottenError';
  }
}
