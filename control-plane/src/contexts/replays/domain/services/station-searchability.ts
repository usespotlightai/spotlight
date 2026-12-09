import type { ClaimFlips } from '@replays/domain/services/claim-flips';
import {
  type LeftOutRuns,
  leftOutOf,
  type RecentRun,
} from '@replays/domain/services/left-out-runs';
import type { HealthRefusal } from '@replays/domain/services/search-schedule';

export const NOT_SEARCHABLE_KINDS = [
  'searches-off',
  'no-judge',
  'no-replay-check',
  'no-runs-to-replay',
  'replay-off-live',
  'replay-uncalibrated',
  'noisy',
  'judge-unstable',
  'flaky-checks',
  'no-headroom',
  'awaiting-live-runs',
] as const satisfies readonly (
  | HealthRefusal['reason']
  | 'searches-off'
  | 'no-judge'
  | 'no-replay-check'
  | 'no-runs-to-replay'
  | 'awaiting-live-runs'
)[];

type Refused = HealthRefusal['warning'];

export type NotSearchable =
  | {
      readonly kind: 'searches-off' | 'no-judge' | 'no-replay-check';
    }
  | {
      readonly kind: 'no-runs-to-replay';
      readonly recentRuns: number;
      readonly leftOut: readonly LeftOutRuns[];
    }
  | {
      readonly kind: 'awaiting-live-runs';
      readonly runs: number;
      readonly needed: number;
    }
  | Exclude<Refused, { readonly kind: 'judge-unstable' }>
  | (Extract<Refused, { readonly kind: 'judge-unstable' }> & {
      readonly claimFlips: readonly ClaimFlips[];
    });

// Replays without claims are still judged against the accepted change, so a search runs; it only tells less apart.
export const blocksSearch = (reason: NotSearchable): boolean =>
  reason.kind !== 'no-judge';

export const SEVERITIES = ['warning', 'info'] as const;

export type Severity = (typeof SEVERITIES)[number];

const awaitsAcceptedWork = (reason: NotSearchable): boolean =>
  reason.kind === 'no-runs-to-replay' && reason.leftOut.length === 0;

// Clears by itself as the team's work goes on, so it needs no fix.
const awaitsWork = (reason: NotSearchable): boolean =>
  awaitsAcceptedWork(reason) || reason.kind === 'awaiting-live-runs';

export const severityOf = (reason: NotSearchable): Severity =>
  blocksSearch(reason) && reason.kind !== 'searches-off' && !awaitsWork(reason)
    ? 'warning'
    : 'info';

export const searchableOf = (
  reasons: readonly NotSearchable[],
  runsToReplay: number,
): boolean => runsToReplay > 0 && !reasons.some(blocksSearch);

// Everything that keeps a search of the station from starting or from being trusted, each one something people can fix; the set's health and calibration refuse it as the schedule does.
type Station = {
  readonly searchesOn: boolean;
  readonly judged: boolean;
  readonly replayCheck: boolean;
  readonly runsToReplay: number;
  readonly recentRuns: readonly RecentRun[];
  readonly refusals: readonly HealthRefusal[];
  readonly claimFlips: readonly ClaimFlips[];
  // A new live config's live runs, while a search here waits for more before it calibrates.
  readonly liveRunsAwaited: {
    readonly runs: number;
    readonly needed: number;
  } | null;
};

export const notSearchableOf = (input: Station): readonly NotSearchable[] =>
  input.searchesOn ? fixableOf(input) : [{ kind: 'searches-off' }];

const fixableOf = (input: Station): readonly NotSearchable[] => [
  ...(input.judged ? [] : [{ kind: 'no-judge' } as const]),
  ...(input.replayCheck ? [] : [{ kind: 'no-replay-check' } as const]),
  ...(input.runsToReplay > 0 || input.recentRuns.length === 0
    ? []
    : [
        {
          kind: 'no-runs-to-replay',
          recentRuns: input.recentRuns.length,
          leftOut: leftOutOf(input.recentRuns),
        } as const,
      ]),
  ...input.refusals.map(({ warning }): NotSearchable =>
    warning.kind === 'judge-unstable'
      ? { ...warning, claimFlips: input.claimFlips }
      : warning,
  ),
  ...(input.liveRunsAwaited
    ? [{ kind: 'awaiting-live-runs', ...input.liveRunsAwaited } as const]
    : []),
];
