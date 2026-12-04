import {
  type RunDigest,
  runDigestKeyOf,
} from '@maintenance/domain/aggregates/run-digest.aggregate';
import type {
  DigestCap,
  RecordedRun,
  RecordedRunsRead,
} from '@maintenance/domain/value-objects/digest-read';

interface DigestedRun {
  readonly run: RecordedRun;
  readonly digests: readonly RunDigest[];
}

type DigestedRunsRead =
  | { readonly kind: 'read'; readonly runs: readonly DigestedRun[] }
  | { readonly kind: 'cut'; readonly cap: DigestCap }
  | { readonly kind: 'undigested' };

// The run's digests of at least that shape, or null when one of its recorded attempts has none.
export const currentDigestsOf = (
  run: RecordedRun,
  shape: number,
): readonly RunDigest[] | null => {
  const digests = run.digests.filter((each) => each.shape >= shape);
  const keys = new Set(digests.map((each) => each.key));

  return run.attempts.every((attempt) =>
    keys.has(runDigestKeyOf(run.runId, attempt)),
  )
    ? digests
    : null;
};

export const digestedRunsOf = (
  read: RecordedRunsRead,
  input: { readonly since: Date; readonly shape: number },
): DigestedRunsRead => {
  if (
    read.cut !== null &&
    input.since.getTime() < read.cut.completeSince.getTime()
  ) {
    return { kind: 'cut', cap: read.cut.cap };
  }

  const runs: DigestedRun[] = [];

  for (const run of read.runs.filter(
    (each) => each.beganAt.getTime() > input.since.getTime(),
  )) {
    const digests = currentDigestsOf(run, input.shape);

    if (digests === null) {
      return { kind: 'undigested' };
    }

    runs.push({ run, digests });
  }

  return { kind: 'read', runs };
};
