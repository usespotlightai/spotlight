import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class InvalidLessonError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(reason: string) {
    super(`A lesson ${reason}.`);
    this.name = 'InvalidLessonError';
  }
}
