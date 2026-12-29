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

/**
 * Whether later work of its task goes on from it. A failed stack is passed over for the one before it, but not a change
 * too large to stack: the stack before that one shows another change.
 */
export const isFollowed = (stack: {
  readonly state: ChangeStackState;
  readonly failure: StackFailure | null;
}): boolean => stack.state !== 'failed' || stack.failure === 'too-large';

/**
 * Whether a person may ask for one more session after it failed. Every session meets a change that is too large again.
 * Nobody reads the stack of a trial, and the trial counted it already.
 */
export const canBeGeneratedAgain = (stack: {
  readonly state: ChangeStackState;
  readonly failure: StackFailure | null;
  readonly trial: boolean;
}): boolean =>
  stack.state === 'failed' && stack.failure !== 'too-large' && !stack.trial;

export type StackCommentKind = 'layers' | 'failed' | 'too-large';

/** What the comment on its pull request says of the newest stack. An older stack may have written the one that is kept. */
export const commentAfter = (stack: {
  readonly state: ChangeStackState;
  readonly failure: StackFailure | null;
}): StackCommentKind | 'keep' => {
  switch (stack.state) {
    case 'generating':
      return 'keep';
    case 'ready':
      return 'layers';
    case 'failed':
      return stack.failure === 'too-large' ? 'too-large' : 'failed';
  }
};
