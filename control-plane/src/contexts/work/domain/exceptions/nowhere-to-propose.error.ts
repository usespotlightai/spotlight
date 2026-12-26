import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class NowhereToProposeError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(reason: string) {
    super(`Can’t propose a task here. Reason: ${reason}`);
    this.name = 'NowhereToProposeError';
  }
}
