import type {
  NotSearchableResponseDto,
  StationSearchabilityResponseDto,
} from '@/lib/api';
import { perWorld } from '@/mocks/world';

const OFF_LIVE: NotSearchableResponseDto = {
  kind: 'replay-off-live',
  reason:
    'replays don’t track live: success 55% (at least 70%), A/A disagreement 30% (at most 20%)',
  todo: 'fix what makes replays fail where live runs passed, then start a calibration again',
  blocking: true,
  says: 'Not searchable: replays don’t track live: success 55% (at least 70%), A/A disagreement 30% (at most 20%) — fix what makes replays fail where live runs passed, then start a calibration again.',
};

const SEARCHES_OFF: NotSearchableResponseDto = {
  kind: 'searches-off',
  reason: 'searches are off for this station',
  todo: 'turn search on for the line or the station',
  blocking: true,
  says: 'Not searchable: searches are off for this station — turn search on for the line or the station.',
};

const TOO_FEW: NotSearchableResponseDto = {
  kind: 'replay-uncalibrated',
  reason: 'too few tasks replayed twice to calibrate: 3, 8 needed',
  todo: 'start a calibration of the station, or raise the replay_check ceiling so a replay reaches more tasks',
  blocking: true,
  says: 'Not searchable: too few tasks replayed twice to calibrate: 3, 8 needed — start a calibration of the station, or raise the replay_check ceiling so a replay reaches more tasks.',
};

const NO_JUDGE: NotSearchableResponseDto = {
  kind: 'no-judge',
  reason: 'the station has no judge',
  todo: 'add a judge block with claims that a good run at this station makes true',
  blocking: false,
  says: 'Searches tell less apart: the station has no judge — add a judge block with claims that a good run at this station makes true.',
};

// Only Implementation has a judge; Triage's replays drift from live, and Spec has searches off and too few replays.
const seed = (): Record<string, readonly NotSearchableResponseDto[]> => ({
  station_triage: [OFF_LIVE, NO_JUDGE],
  station_spec: [SEARCHES_OFF, TOO_FEW, NO_JUDGE],
  station_review: [NO_JUDGE],
});

const reasons = perWorld((kind) => (kind === 'empty' ? {} : seed()));

export const stationSearchabilityOf = (
  stationId: string,
): StationSearchabilityResponseDto => {
  const held = reasons()[stationId] ?? [];

  return {
    stationId,
    searchable: !held.some((each) => each.blocking),
    calibration: held.includes(TOO_FEW)
      ? 'too-few'
      : held.includes(OFF_LIVE)
        ? 'off-live'
        : 'tracks-live',
    reasons: [...held],
  };
};
