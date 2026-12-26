import {
  barSaid,
  MORE_DECIDED,
  offLiveFixes,
} from '@replays/application/rendering/skip-advice';
import type {
  CalibrationLack,
  CalibrationMiss,
  SetShortfall,
} from '@replays/domain/services/calibration-lack';

const sentence = (clause: string): string =>
  `${clause.charAt(0).toUpperCase()}${clause.slice(1)}.`;

const tasksOf = (count: number): string => (count === 1 ? 'task' : 'tasks');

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
      return `Replays of accepted runs succeeded in ${count} of ${of}, ${barSaid(bar)} needed.`;
    case 'sent-back':
      return `Replays of sent-back runs succeeded in ${count} of ${of}, at most ${barSaid(bar)} allowed.`;
    case 'discordance':
      return `Two replays disagreed on ${count} of ${of} tasks, at most ${barSaid(bar)} allowed.`;
  }
};

// The step that helps: more decided work of the kind the replay set lacks, or, where the set holds enough and the reading's replay stopped at its ceiling, a bigger calibration. A reading that ended under its ceiling on a set that holds enough needs neither: the next calibration reads the set as it is (R11-P2-89).
const stepOf = (
  set: SetShortfall | null,
  ceilingReached: boolean,
): string | null => {
  switch (set?.lack) {
    case undefined:
      return ceilingReached ? RAISE_CEILING : null;
    case 'tasks':
      return `Accept ${set.more} more ${tasksOf(set.more)} at the station.`;
    case 'sent-back':
      return `Send back ${set.more} more first ${set.more === 1 ? 'run' : 'runs'} the station gets wrong.`;
    case 'sides':
      return sentence(MORE_DECIDED);
  }
};

const withStep = (
  said: string,
  lack: { readonly set: SetShortfall | null; readonly ceilingReached?: true },
): string => {
  const step = stepOf(lack.set, lack.ceilingReached === true);

  return step === null ? said : `${said} ${step}`;
};

// The side a reading read too few of: with one side at its minimum, the other is what it lacks (R11-P2-89).
const sidesSaid = ({
  accepted,
  sentBack,
  needed,
}: {
  readonly accepted: number;
  readonly sentBack: number;
  readonly needed: number;
}): string => {
  if (accepted >= needed) {
    return `Calibration read ${accepted} accepted tasks but only ${sentBack} sent-back.`;
  }
  if (sentBack >= needed) {
    return `Calibration read ${sentBack} sent-back tasks but only ${accepted} accepted.`;
  }

  return `Calibration read ${accepted} accepted and ${sentBack} sent-back tasks, ${needed} needed on a side.`;
};

/** What the reading that stopped a search lacked, with its counts, then the step that helps. */
export const calibrationLackText = (lack: CalibrationLack): string => {
  switch (lack.kind) {
    case 'paired':
      return withStep(
        `Calibration replayed ${lack.read} ${tasksOf(lack.read)} twice, ${lack.needed} needed.`,
        lack,
      );
    case 'sent-back':
      return withStep(
        `Calibration read ${lack.read} sent-back ${tasksOf(lack.read)}, ${lack.needed} needed.`,
        lack,
      );
    case 'sides':
      return withStep(sidesSaid(lack), lack);
    case 'off-live':
      return [
        ...lack.misses.map(missSaid),
        sentence(offLiveFixes(lack.misses.map((each) => each.figure))),
      ].join(' ');
  }
};
