import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class HarnessProfileJudgesError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(key: string) {
    super(`Harness profile ${key} is the team's judge profile.`);
    this.name = 'HarnessProfileJudgesError';
  }
}
