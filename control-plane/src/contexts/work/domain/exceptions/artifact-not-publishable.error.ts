import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class ArtifactNotPublishableError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(reason: string) {
    super(`You cannot publish an artifact here: ${reason}.`);
    this.name = 'ArtifactNotPublishableError';
  }
}
