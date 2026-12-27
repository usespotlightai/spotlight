import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class NotebookChangedError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(revision: number) {
    super(
      `Somebody else changed the notebook meanwhile. Its newest revision is ${revision}. Please read it again and add your change to it.`,
    );
    this.name = 'NotebookChangedError';
  }
}
