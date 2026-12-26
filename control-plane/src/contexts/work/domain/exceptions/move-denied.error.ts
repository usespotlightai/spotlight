import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';
import type { MoveDenial } from '@work/domain/value-objects/line-denial';

const WHY: Record<MoveDenial, string> = {
  'out-of-completed': 'Completed tasks can’t be moved.',
  'between-work-stations':
    'Only runs can move tasks between active stations. You can send a finished task back to an earlier station or to a destination configured for its current station.',
};

export class MoveDeniedError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(denial: MoveDenial, from: string, to: string) {
    super(`Can’t move the task from ${from} to ${to}. ${WHY[denial]}`);
    this.name = 'MoveDeniedError';
  }
}
