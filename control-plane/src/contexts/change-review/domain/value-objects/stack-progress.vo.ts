import {
  CHANGE_STACK_LIFECYCLE,
  type ChangeStackState,
} from '@change-review/domain/lifecycles/change-stack.lifecycle';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';

export const isShownForTask = (state: ChangeStackState): boolean =>
  state !== 'failed';

/**
 * Why a change stack stopped without being ready. Nothing fails a stack as `too-large` or `insufficient-credits` any
 * more: those come from stacks Spotlight drafted with its own model calls, and stay so that stored stacks still read.
 */
export const STACK_FAILURES = [
  'not-generated',
  'too-large',
  'broke-rules',
  'insufficient-credits',
] as const;

export type StackFailure = (typeof STACK_FAILURES)[number];

/** The failures a stack can still come to. */
export type ProducedStackFailure = Exclude<
  StackFailure,
  'too-large' | 'insufficient-credits'
>;

export class StackProgress {
  private constructor(
    readonly state: ChangeStackState,
    readonly failure: StackFailure | null,
    readonly startedAt: Date,
    readonly completedAt: Date | null,
  ) {}

  static generating(startedAt: Date): StackProgress {
    return new StackProgress('generating', null, startedAt, null);
  }

  static rehydrate(input: {
    state: ChangeStackState;
    failure: StackFailure | null;
    startedAt: Date;
    completedAt: Date | null;
  }): StackProgress {
    if ((input.state === 'generating') !== (input.completedAt === null)) {
      throw new InconsistentStateError(
        'change stack',
        'is completed and generating at once',
      );
    }

    if ((input.state === 'failed') !== (input.failure !== null)) {
      throw new InconsistentStateError(
        'change stack',
        'has a failure that does not match its state',
      );
    }

    return new StackProgress(
      input.state,
      input.failure,
      input.startedAt,
      input.completedAt,
    );
  }

  ready(event: 'propose' | 'redraft', now: Date): StackProgress {
    return new StackProgress(
      CHANGE_STACK_LIFECYCLE.next(event, this.state),
      null,
      this.startedAt,
      now,
    );
  }

  failed(failure: ProducedStackFailure, now: Date): StackProgress {
    return new StackProgress(
      CHANGE_STACK_LIFECYCLE.next('fail', this.state),
      failure,
      this.startedAt,
      now,
    );
  }
}
