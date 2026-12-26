import type { ChangeStackState } from '@change-review/domain/lifecycles/change-stack.lifecycle';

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
  'no-draft-in-time',
] as const;

export type StackFailure = (typeof STACK_FAILURES)[number];

/** The failures a stack can still come to. */
export type ProducedStackFailure = Exclude<
  StackFailure,
  'too-large' | 'insufficient-credits'
>;
