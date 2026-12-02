import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class InvalidAgentCommandError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(reason: string) {
    super(`Agent command ${reason}.`);
    this.name = 'InvalidAgentCommandError';
  }
}
