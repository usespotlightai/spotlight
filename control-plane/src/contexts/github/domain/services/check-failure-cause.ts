/** How a failed check run began, as GitHub tells it: ended by GitHub before it started, run with some steps, or unread. */
export type CheckRunStart =
  | { readonly kind: 'not-started' }
  | { readonly kind: 'ran'; readonly steps: number }
  | { readonly kind: 'unread' };

/** Whether a check failed on GitHub's side, before it ran any of the change, or on the code it ran. */
export type CheckFailureCause = 'infrastructure' | 'code';

export const checkFailureCauseOf = (
  start: CheckRunStart,
): CheckFailureCause => {
  switch (start.kind) {
    case 'not-started':
      return 'infrastructure';
    case 'ran':
      return start.steps === 0 ? 'infrastructure' : 'code';
    case 'unread':
      return 'code';
  }
};

export const failedOnInfrastructure = (
  starts: readonly CheckRunStart[],
): boolean =>
  starts.length > 0 &&
  starts.every((each) => checkFailureCauseOf(each) === 'infrastructure');
