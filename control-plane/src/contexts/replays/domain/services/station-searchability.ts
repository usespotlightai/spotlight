import type { CalibrationGate } from '@replays/domain/services/calibration-status';
import type { SearchWarning } from '@replays/domain/services/search-warnings';

export const NOT_SEARCHABLE_KINDS = [
  'searches-off',
  'no-judge',
  'no-replay-check',
  'no-runs-to-replay',
  'replay-off-live',
  'replay-uncalibrated',
] as const;

export type NotSearchable =
  | {
      readonly kind:
        | 'searches-off'
        | 'no-judge'
        | 'no-replay-check'
        | 'no-runs-to-replay';
    }
  | Extract<
      SearchWarning,
      { readonly kind: 'replay-off-live' | 'replay-uncalibrated' }
    >;

// Replays without claims are still judged against the accepted change, so a search runs; it only tells less apart.
export const blocksSearch = (reason: NotSearchable): boolean =>
  reason.kind !== 'no-judge';

// Everything that keeps a search of the station from starting or from being trusted, each one something people can fix.
export const notSearchableOf = (input: {
  readonly searchesOn: boolean;
  readonly judged: boolean;
  readonly replayCheck: boolean;
  readonly runsToReplay: number;
  readonly calibration: CalibrationGate | null;
}): readonly NotSearchable[] => {
  const { calibration } = input;

  return [
    ...(input.searchesOn ? [] : [{ kind: 'searches-off' } as const]),
    ...(input.judged ? [] : [{ kind: 'no-judge' } as const]),
    ...(input.replayCheck ? [] : [{ kind: 'no-replay-check' } as const]),
    ...(input.runsToReplay > 0 ? [] : [{ kind: 'no-runs-to-replay' } as const]),
    ...(calibration?.kind === 'refused' &&
    (calibration.warning.kind === 'replay-off-live' ||
      calibration.warning.kind === 'replay-uncalibrated')
      ? [calibration.warning]
      : []),
  ];
};
