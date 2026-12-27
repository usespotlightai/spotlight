import type { ChangeStackState } from '@change-review/domain/lifecycles/change-stack.lifecycle';
import type { StackFailure } from '@change-review/domain/value-objects/stack-progress.vo';
import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

const REASONS: Readonly<Record<ChangeStackState, string>> = {
  generating: 'Spotlight is already generating this change stack.',
  ready: 'This change stack is ready.',
  // Only that of a trial, which people know as a replay.
  failed:
    'This change stack belongs to a replay, so it can’t be generated again.',
};

/** A person asked to generate a change stack again that is not to be. */
export class GenerationRefusedError extends DomainError {
  readonly kind = 'conflict' as const;

  private constructor(reason: string) {
    super(reason);
    this.name = 'GenerationRefusedError';
  }

  static of(stack: {
    readonly state: ChangeStackState;
    readonly failure: StackFailure | null;
  }): GenerationRefusedError {
    return new GenerationRefusedError(
      stack.failure === 'too-large'
        ? 'This change is too large for one change stack.'
        : REASONS[stack.state],
    );
  }
}
