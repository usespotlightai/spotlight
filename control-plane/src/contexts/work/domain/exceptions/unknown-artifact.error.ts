import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class UnknownArtifactError extends DomainError {
  readonly kind = 'not-found' as const;

  constructor(artifactId: string) {
    super(`Artifact ${artifactId} not found.`);
    this.name = 'UnknownArtifactError';
  }
}
