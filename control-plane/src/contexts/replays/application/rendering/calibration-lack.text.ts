import {
  MORE_DECIDED,
  offLiveFixes,
  percent,
} from '@replays/application/rendering/skip-advice';
import type {
  CalibrationLack,
  CalibrationMiss,
  SetShortfall,
} from '@replays/domain/services/calibration-lack';

const sentence = (clause: string): string =>
  `${clause.charAt(0).toUpperCase()}${clause.slice(1)}.`;

const RAISE_CEILING = 'Raise the ceiling of the line’s replay_check block.';

const missSaid = ({
  figure,
  count,
  of,
  bar,
  passedEverySeen,
}: CalibrationMiss): string => {
  if (passedEverySeen) {
    return `The judge passed every sent-back task it saw: ${count} of ${of} runs.`;
  }

  switch (figure) {
    case 'success':
      return `Replays of accepted runs succeeded in ${count} of ${of}, ${percent(bar)} needed.`;
    case 'sent-back':
      return `Replays of sent-back runs succeeded in ${count} of ${of}, at most ${percent(bar)} allowed.`;
    case 'discordance':
      return `Two replays disagreed on ${count} of ${of} tasks, at most ${percent(bar)} allowed.`;
  }
};

// The step that helps: more decided work of the kind the replay set lacks, or a bigger calibration of the set it has.
const stepOf = (set: SetShortfall | null): string => {
  switch (set?.lack) {
    case undefined:
      return RAISE_CEILING;
    case 'tasks':
      return `Accept ${set.more} more tasks at the station.`;
    case 'sent-back':
      return `Send back ${set.more} more first runs the station gets wrong.`;
    case 'sides':
      return sentence(MORE_DECIDED);
  }
};

/** What the reading that stopped a search lacked, with its counts, then the step that helps. */
export const calibrationLackText = (lack: CalibrationLack): string => {
  switch (lack.kind) {
    case 'paired':
      return `Calibration replayed ${lack.read} tasks twice, ${lack.needed} needed. ${stepOf(lack.set)}`;
    case 'sent-back':
      return `Calibration read ${lack.read} sent-back tasks, ${lack.needed} needed. ${stepOf(lack.set)}`;
    case 'sides':
      return `Calibration read ${lack.accepted} accepted and ${lack.sentBack} sent-back tasks, ${lack.needed} needed on a side. ${stepOf(lack.set)}`;
    case 'off-live':
      return [
        ...lack.misses.map(missSaid),
        sentence(offLiveFixes(lack.misses.map((each) => each.figure))),
      ].join(' ');
  }
};
