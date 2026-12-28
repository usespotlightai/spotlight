import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class NotebookChangedError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(revision: number) {
    super(
      `The notebook has changed. The latest revision is ${revision}. Read it again and add your change.`,
    );
    this.name = 'NotebookChangedError';
  }
}
