import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class ArtifactVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(artifactId: string) {
    super(`Artifact ${artifactId} changed at the same time. Try again.`);
    this.name = 'ArtifactVersionConflictError';
  }
}
