import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class EgressInUseError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(
    key: string,
    readonly pools: readonly string[],
  ) {
    super(
      `Egress ${key} is in use. Remove provision.egress from the following runner pools first: ${pools.join(', ')}`,
    );
    this.name = 'EgressInUseError';
  }
}
