import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class NoFreshHeldOutError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(
    readonly available: number,
    readonly wanted: number,
  ) {
    super(
      `A search needs ${wanted} held-out tasks outside the pattern's own and those an earlier gate for it used. Tasks it can hold out: ${available}`,
    );
    this.name = 'NoFreshHeldOutError';
  }
}
