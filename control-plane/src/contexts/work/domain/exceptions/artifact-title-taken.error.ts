import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class ArtifactTitleTakenError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(title: string) {
    super(`This chat published ${title} at the same time. Try again.`);
    this.name = 'ArtifactTitleTakenError';
  }
}
