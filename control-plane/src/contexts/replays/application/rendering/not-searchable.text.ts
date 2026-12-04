import type { SearchWarning } from '@replays/domain/services/search-warnings';
import {
  blocksSearch,
  type NotSearchable,
} from '@replays/domain/services/station-searchability';

export interface NotSearchableText {
  readonly kind: NotSearchable['kind'];
  readonly reason: string;
  readonly todo: string;
  readonly blocking: boolean;
}

const percent = (share: number): string => `${Math.round(share * 100)}%`;

const offLiveFigures = (
  reason: Extract<SearchWarning, { readonly kind: 'replay-off-live' }>,
): string => {
  const success = `Replays succeed on ${percent(reason.success)} of tasks. Minimum: ${percent(reason.minSuccess)}.`;
  const discordance = `Two replays of a task disagree on ${percent(reason.discordance)} of tasks. Maximum: ${percent(reason.maxDiscordance)}.`;
  const tooRare = reason.success < reason.minSuccess;
  const tooOften = reason.discordance > reason.maxDiscordance;

  if (tooRare === tooOften) {
    return `${success} ${discordance}`;
  }

  return tooRare ? success : discordance;
};

const wordsOf = (
  reason: NotSearchable,
): { readonly reason: string; readonly todo: string } => {
  switch (reason.kind) {
    case 'searches-off':
      return {
        reason: 'Searches are off for this station.',
        todo: 'To let Spotlight search for a better config, please turn search on for the line or the station.',
      };
    case 'no-judge':
      return {
        reason: 'The station has no judge.',
        todo: 'Searches compare replays only with the change people accepted. Please add a judge block with claims that a good run at this station makes true.',
      };
    case 'no-replay-check':
      return {
        reason: 'The line has no replay_check block.',
        todo: 'A calibration replays the station under the ceiling of this block. Please add a replay_check block to the line.',
      };
    case 'no-runs-to-replay':
      return {
        reason: 'The station has no accepted runs to replay.',
        todo: 'Searches replay only the tasks that people accepted. Please accept work done at this station.',
      };
    case 'replay-off-live':
      return {
        reason: 'Replays of the live config don’t track live runs.',
        todo: `${offLiveFigures(reason)} Please fix what makes replays fail where live runs passed. Then start a calibration again.`,
      };
    case 'replay-uncalibrated':
      return reason.tasks < reason.minTasks
        ? {
            reason: 'The replay set has too few accepted tasks to calibrate.',
            todo: `Accepted tasks: ${reason.tasks} of ${reason.minTasks} needed. Please accept more work done at this station.`,
          }
        : {
            reason: 'Too few tasks were replayed twice to calibrate.',
            todo: `Tasks replayed twice: ${reason.pairedTasks} of ${reason.minTasks} needed. Please start a calibration of the station, or raise the ceiling of the line’s replay_check block.`,
          };
  }
};

export const notSearchableText = (
  reason: NotSearchable,
): NotSearchableText => ({
  kind: reason.kind,
  ...wordsOf(reason),
  blocking: blocksSearch(reason),
});
