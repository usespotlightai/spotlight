/** The commit a checkout of a run stood on, by the checkout's folder. */
export interface CheckoutCommit {
  readonly path: string;
  readonly commit: string;
}

/**
 * Whether a run committed work of its own: whether it left a checkout on another commit than the one it began on.
 * Null where that is not known: the run reported no start, or no end for a checkout it left unmoved.
 */
export const committedSinceStart = (
  began: readonly CheckoutCommit[] | null,
  ended: readonly CheckoutCommit[],
): boolean | null => {
  if (began === null || began.length === 0) {
    return null;
  }

  const ends = began.map(
    (start) => ended.find((end) => end.path === start.path)?.commit ?? null,
  );

  if (ends.some((end, at) => end !== null && end !== began[at]?.commit)) {
    return true;
  }

  return ends.includes(null) ? null : false;
};
