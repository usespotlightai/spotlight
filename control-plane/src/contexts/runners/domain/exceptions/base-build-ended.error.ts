import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class BaseBuildEndedError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(name: string, state: string) {
    super(`The build of base ${name} is already ${state}.`);
    this.name = 'BaseBuildEndedError';
  }
}
