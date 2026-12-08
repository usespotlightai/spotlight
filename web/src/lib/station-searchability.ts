import type {
  NotSearchableResponseDto,
  StationSearchabilityResponseDto,
} from '@/lib/api';

type Reason = NotSearchableResponseDto;
type Kind = Reason['kind'];

export const SEARCHABILITY_LABEL = 'What keeps config search back';

const turnedOff = (reason: Reason): boolean => reason.kind === 'searches-off';

export const shownReasons = (
  searchability: StationSearchabilityResponseDto | undefined,
): readonly Reason[] => {
  const reasons = searchability?.reasons ?? [];
  const off = reasons.find(turnedOff);

  if (off) {
    return [off];
  }

  return [...reasons].sort((a, b) => Number(b.blocking) - Number(a.blocking));
};

const holdsSearch = (reason: Reason): boolean =>
  reason.blocking && !turnedOff(reason);

export const warns = (reason: Reason): boolean => reason.severity === 'warning';

export const keepsSearchBack = (
  searchability: StationSearchabilityResponseDto | undefined,
): boolean => shownReasons(searchability).some(holdsSearch);

const PROMPTS: Readonly<Record<Kind, string | null>> = {
  'searches-off': null,
  'no-runs-to-replay': null,
  'no-judge':
    'Add a judge block to this station, with claims that a good run at this station makes true.',
  'no-replay-check':
    'Add a replay_check block to the line of this station, with a ceiling that lets a calibration replay the station.',
  'replay-off-live':
    'Replays of the live config of this station don’t track live runs. Find what makes replays fail where live runs passed, and propose a fix.',
  'replay-uncalibrated':
    'Too few tasks at this station were calibrated. Find out why, and propose a change to the replay_check block of the line if it helps.',
  noisy:
    'Two replays of the same task at this station often end differently. Find out why, and propose a fix.',
  'judge-unstable':
    'The judge of this station gives different verdicts for the same run. Propose more exact wording for the claims whose result changes most.',
  'flaky-checks':
    'The check of this station gives different results on the same change. Find what makes it flaky, and propose a fix.',
  'no-headroom': null,
};

export const promptOf = (reason: Reason): string | null => PROMPTS[reason.kind];

// The reasons whose fix ends in starting a calibration of the station.
const CALIBRATES: readonly Kind[] = ['replay-uncalibrated', 'replay-off-live'];

export const asksForCalibration = (reason: Reason): boolean =>
  CALIBRATES.includes(reason.kind);
