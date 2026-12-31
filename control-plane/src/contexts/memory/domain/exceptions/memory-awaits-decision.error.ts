import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

// Names no words of the proposal: nobody approved them yet, and they can come from outside.
export class MemoryAwaitsDecisionError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor() {
    super(
      'The same is already proposed to the team. A person decides on it, so propose nothing.',
    );
    this.name = 'MemoryAwaitsDecisionError';
  }
}
