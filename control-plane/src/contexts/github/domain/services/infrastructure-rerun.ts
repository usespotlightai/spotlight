const MINUTE_MS = 60_000;

const WAITS_MS: readonly number[] = [MINUTE_MS, 5 * MINUTE_MS, 15 * MINUTE_MS];

export const MAX_INFRASTRUCTURE_RERUNS = WAITS_MS.length;

export type InfrastructureRerun =
  | { readonly kind: 'due'; readonly at: Date }
  | { readonly kind: 'exhausted' };

/** When to run again the checks that failed on GitHub's side in their attempt'th run, waiting longer each time, and no more past the last wait. */
export const infrastructureRerunOf = (
  attempt: number,
  failedAt: Date,
): InfrastructureRerun => {
  const after = Math.max(attempt, 1);

  return after > WAITS_MS.length
    ? { kind: 'exhausted' }
    : {
        kind: 'due',
        at: new Date(failedAt.getTime() + (WAITS_MS[after - 1] ?? 0)),
      };
};
