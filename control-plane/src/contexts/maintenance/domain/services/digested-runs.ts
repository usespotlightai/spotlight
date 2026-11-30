import {
  type RunDigest,
  runDigestKeyOf,
} from '@maintenance/domain/aggregates/run-digest.aggregate';
import type {
  RecordedRun,
  RecordedRunsRead,
} from '@maintenance/domain/value-objects/digest-read';

interface DigestedRun {
  readonly run: RecordedRun;
  readonly digests: readonly RunDigest[];
}

type DigestedRunsRead =
  | { readonly kind: 'read'; readonly runs: readonly DigestedRun[] }
  | Exclude<RecordedRunsRead, { readonly kind: 'read' }>
  | { readonly kind: 'undigested' };

const currentDigestsOf = (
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
  if (read.kind === 'cut') {
    return read;
  }

  const runs: DigestedRun[] = [];

  for (const run of read.runs.filter(
    (each) => each.beganAt.getTime() >= input.since.getTime(),
  )) {
    const digests = currentDigestsOf(run, input.shape);

    if (digests === null) {
      return { kind: 'undigested' };
    }

    runs.push({ run, digests });
  }

  return { kind: 'read', runs };
};
