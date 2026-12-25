import type {
  NotSearchableResponseDto,
  StationSearchabilityResponseDto,
} from '@/lib/api';
import { t } from '@/lib/i18n';

type Reason = NotSearchableResponseDto;
type Kind = Reason['kind'];

export const SEARCHABILITY_LABEL = t(
  'stations.stationSearchability.whatKeepsConfigSearchBack',
);

export const shownReasons = (
  searchability: StationSearchabilityResponseDto | undefined,
): readonly Reason[] =>
  [...(searchability?.reasons ?? [])].sort(
    (a, b) => Number(b.blocking) - Number(a.blocking),
  );

export const warns = (reason: Reason): boolean => reason.severity === 'warning';

export const keepsSearchBack = (
  searchability: StationSearchabilityResponseDto | undefined,
): boolean =>
  shownReasons(searchability).some(warns) ||
  (searchability?.raise ?? null) !== null;

const PROMPTS: Readonly<Record<Kind, string | null>> = {
  'searches-off': null,
  'no-runs-to-replay': null,
  'no-judge': t('stations.stationSearchability.addAJudgeBlockTo'),
  'no-replay-check': t('stations.stationSearchability.addAReplayCheckBlock'),
  'replay-off-live': t('stations.stationSearchability.replaysOfTheLiveConfig'),
  'replay-uncalibrated': t('stations.stationSearchability.tooFewTasksAtThis'),
  noisy: t('stations.stationSearchability.twoReplaysOfTheSame'),
  'judge-unstable': t('stations.stationSearchability.theJudgeOfThisStation'),
  'flaky-checks': t('stations.stationSearchability.theCheckOfThisStation'),
  'no-headroom': null,
  'awaiting-live-runs': null,
};

export const promptOf = (reason: Reason): string | null => PROMPTS[reason.kind];

// The reasons whose fix ends in starting a calibration of the station.
const CALIBRATES: readonly Kind[] = ['replay-uncalibrated', 'replay-off-live'];

export const asksForCalibration = (reason: Reason): boolean =>
  CALIBRATES.includes(reason.kind);
