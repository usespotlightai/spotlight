import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class InvalidConfigChangeOutcomeError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(reason: string) {
    super(`Config change outcome ${reason}.`);
    this.name = 'InvalidConfigChangeOutcomeError';
  }
}
