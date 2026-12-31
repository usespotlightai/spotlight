import type { StandingMemory } from '@memory/domain/value-objects/standing-memory.vo';
import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

const SHOWN = 5;

export class AlikeMemoriesError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(alike: readonly StandingMemory[]) {
    super(
      [
        'The team already remembers something alike:',
        ...alike
          .slice(0, SHOWN)
          .map((each) => `- ${each.key.value}: ${each.body.value}`),
        'If one says the same, propose nothing. Else name each one: as replaced when it is now wrong or incomplete, or as beside the new memory when both are true.',
      ].join('\n'),
    );
    this.name = 'AlikeMemoriesError';
  }
}
