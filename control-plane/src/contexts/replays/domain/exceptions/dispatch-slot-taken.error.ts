import type { DispatchPool } from '@replays/domain/value-objects/dispatch-pool.vo';
import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class DispatchSlotTakenError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(pool: DispatchPool) {
    super(
      `Another replay claimed a slot in dispatch pool ${pool.value}. Try again.`,
    );
    this.name = 'DispatchSlotTakenError';
  }
}
