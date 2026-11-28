import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class InvalidJudgeReasonError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(reason: string) {
    super(`Judge reason ${reason}.`);
    this.name = 'InvalidJudgeReasonError';
  }
}
