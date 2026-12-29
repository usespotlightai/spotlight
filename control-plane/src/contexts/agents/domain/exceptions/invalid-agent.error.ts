import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class InvalidAgentError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(
    readonly field: readonly string[],
    readonly because: string,
    message = `The ${field.join('.')} of an agent ${because}.`,
  ) {
    super(message);
    this.name = 'InvalidAgentError';
  }
}
