import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class NoFreshHeldOutError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(
    readonly available: number,
    readonly wanted: number,
  ) {
    super(
      `A search needs ${wanted} held-out tasks outside those it keeps searched: the pattern's own, a few others to compare it on, and those an earlier gate for it used. Tasks it can hold out: ${available}`,
    );
    this.name = 'NoFreshHeldOutError';
  }
}
