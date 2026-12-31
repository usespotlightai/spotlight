import type { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class MemoryAwaitsDecisionError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(body: MemoryBody) {
    super(
      `A memory in almost the same words is already proposed to the team: “${body.value}” If yours says something else, tell the team instead.`,
    );
    this.name = 'MemoryAwaitsDecisionError';
  }
}
