import type { ChangeStackState } from '@change-review/domain/lifecycles/change-stack.lifecycle';

/**
 * Why a change stack stopped without being ready. Nothing fails a stack as `insufficient-credits` any more: that comes
 * from stacks Spotlight drafted with its own model calls, and stays so that stored stacks still read.
 */
export const STACK_FAILURES = [
  'not-generated',
  'too-large',
  'broke-rules',
  'insufficient-credits',
  'no-draft-in-time',
] as const;

export type StackFailure = (typeof STACK_FAILURES)[number];

/** The failures a stack can still come to. */
export type ProducedStackFailure = Exclude<
  StackFailure,
  'insufficient-credits'
>;

/** A change too large to stack is shown with its reason: the stack before it shows another change. */
export const isShownForTask = (stack: {
  readonly state: ChangeStackState;
  readonly failure: StackFailure | null;
}): boolean => stack.state !== 'failed' || stack.failure === 'too-large';
