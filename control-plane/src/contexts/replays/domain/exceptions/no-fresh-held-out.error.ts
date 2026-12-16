import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class NoFreshHeldOutError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(
    readonly available: number,
    readonly wanted: number,
  ) {
    super(
      `A search needs ${wanted} held-out tasks outside those an earlier gate for the pattern used, and its own unless it is on nearly every task. Tasks it can hold out: ${available}`,
    );
    this.name = 'NoFreshHeldOutError';
  }
}
