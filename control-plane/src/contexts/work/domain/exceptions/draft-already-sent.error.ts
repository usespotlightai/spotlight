import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class DraftAlreadySentError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(taskId: string) {
    super(
      `Someone already sent the shared draft for task ${taskId}. Your version wasn’t sent.`,
    );
    this.name = 'DraftAlreadySentError';
  }
}
