import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class BaseAlreadyBuildingError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(name: string) {
    super(
      `A build of base ${name} is already running. Wait for it, or choose another name.`,
    );
    this.name = 'BaseAlreadyBuildingError';
  }
}
