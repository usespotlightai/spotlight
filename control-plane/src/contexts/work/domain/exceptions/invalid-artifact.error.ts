import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class InvalidArtifactError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(reason: string) {
    super(`Artifact ${reason}.`);
    this.name = 'InvalidArtifactError';
  }
}
