import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class MalformedLifecycleError extends DomainError {
  readonly kind = 'internal' as const;

  constructor(lifecycle: string, problem: string) {
    super(`Lifecycle ${lifecycle} ${problem}`);
    this.name = 'MalformedLifecycleError';
  }
}
