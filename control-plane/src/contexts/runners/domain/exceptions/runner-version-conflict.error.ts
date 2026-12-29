import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class RunnerVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(runnerId: string) {
    super(`Runner ${runnerId} has changed. Reload and try again.`);
    this.name = 'RunnerVersionConflictError';
  }
}
