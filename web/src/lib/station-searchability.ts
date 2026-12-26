import type {
  NotSearchableResponseDto,
  StationSearchabilityResponseDto,
} from '@/lib/api';
import { t } from '@/lib/i18n';

type Reason = NotSearchableResponseDto;
type Kind = Reason['kind'];

export const SEARCHABILITY_LABEL = t('stations.stationSearchability.label');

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
  'no-judge': t('stations.stationSearchability.prompt.noJudge'),
  'no-replay-check': t('stations.stationSearchability.prompt.noReplayCheck'),
  'replay-off-live': t('stations.stationSearchability.prompt.replayOffLive'),
  'replay-uncalibrated': t(
    'stations.stationSearchability.prompt.replayUncalibrated',
  ),
  noisy: t('stations.stationSearchability.prompt.noisy'),
  'judge-unstable': t('stations.stationSearchability.prompt.judgeUnstable'),
  'flaky-checks': t('stations.stationSearchability.prompt.flakyChecks'),
  'no-headroom': null,
  'awaiting-live-runs': null,
};

// While second verdicts of the judge are still to come, its claims may turn out exact enough, so nobody is asked to change them yet.
export const promptOf = (reason: Reason): string | null =>
  reason.pendingJudgings > 0 ? null : PROMPTS[reason.kind];

// The reasons whose fix ends in starting a calibration of the station.
const CALIBRATES: readonly Kind[] = ['replay-uncalibrated', 'replay-off-live'];

export const asksForCalibration = (reason: Reason): boolean =>
  CALIBRATES.includes(reason.kind);
