import type { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class MemoryAlreadyBeingForgottenError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(key: MemoryKey) {
    super(
      `The team already decides on whether to forget ${key.value}, so nothing was proposed now. Propose the new memory again and name ${key.value} as beside it, not as replaced.`,
    );
    this.name = 'MemoryAlreadyBeingForgottenError';
  }
}
