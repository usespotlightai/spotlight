import {
  MORE_UNCORRECTED,
  moreAcceptedTasks,
  offLiveFixes,
} from '@replays/application/rendering/skip-advice';
import {
  blocksSearch,
  type NotSearchable,
} from '@replays/domain/services/station-searchability';

export interface NotSearchableText {
  readonly kind: NotSearchable['kind'];
  readonly reason: string;
  readonly todo: string;
  readonly blocking: boolean;
  readonly says: string;
}

const percent = (share: number): string => `${Math.round(share * 100)}%`;

type OffLive = Extract<NotSearchable, { readonly kind: 'replay-off-live' }>;

const offLiveFigures = (reason: OffLive): string => {
  const success = `success ${percent(reason.success)} (at least ${percent(reason.minSuccess)})`;
  const discordance = `A/A disagreement ${percent(reason.discordance)} (at most ${percent(reason.maxDiscordance)})`;
  const [first, second] =
    reason.shortfalls[0] === 'discordance'
      ? [discordance, success]
      : [success, discordance];

  return `${first}, ${second}`;
};

type Uncalibrated = Extract<
  NotSearchable,
  { readonly kind: 'replay-uncalibrated' }
>;

const uncalibratedWords = (
  reason: Uncalibrated,
): { readonly reason: string; readonly todo: string } => {
  const { tasks, minTasks, uncorrectedTasks, pairedTasks, measured } = reason;

  if (tasks < minTasks) {
    return {
      reason: `too few accepted tasks to calibrate: ${tasks} in the replay set, ${minTasks} needed`,
      todo: measured
        ? `${moreAcceptedTasks(tasks, minTasks)}, then start a calibration of the station`
        : `${moreAcceptedTasks(tasks, minTasks)}; once the replay set has ${minTasks}, the next search calibrates the station by itself`,
    };
  }
  if (uncorrectedTasks < minTasks) {
    return {
      reason: `too few tasks accepted on their first run without a correction to read replay success: ${uncorrectedTasks}, ${minTasks} needed`,
      todo: measured
        ? `${MORE_UNCORRECTED}, then start a calibration of the station`
        : `${MORE_UNCORRECTED}; the next search then calibrates the station by itself`,
    };
  }
  if (measured && pairedTasks >= minTasks) {
    return {
      reason: `the last calibration read success on too few tasks accepted on their first run without a correction; the replay set now has ${uncorrectedTasks}`,
      todo: 'start a calibration of the station',
    };
  }

  return {
    reason: `too few tasks replayed twice to calibrate: ${pairedTasks}, ${minTasks} needed`,
    todo: 'start a calibration of the station, or raise the replay_check ceiling so a replay reaches more tasks',
  };
};

const wordsOf = (
  reason: NotSearchable,
): { readonly reason: string; readonly todo: string } => {
  switch (reason.kind) {
    case 'searches-off':
      return {
        reason: 'searches are off for this station',
        todo: 'turn search on for the line or the station',
      };
    case 'no-judge':
      return {
        reason: 'the station has no judge',
        todo: 'add a judge block with claims that a good run at this station makes true',
      };
    case 'no-replay-check':
      return {
        reason: 'the line has no replay_check',
        todo: 'add a replay_check block to the line, so a calibration can replay the station under its ceiling',
      };
    case 'no-runs-to-replay':
      return {
        reason: 'no accepted runs to replay yet',
        todo: 'accept work done at this station: searches replay tasks people accepted',
      };
    case 'replay-off-live':
      return {
        reason: `replays don’t track live: ${offLiveFigures(reason)}`,
        todo: `${offLiveFixes(reason.shortfalls)}, then start a calibration again`,
      };
    case 'replay-uncalibrated':
      return uncalibratedWords(reason);
  }
};

export const notSearchableText = (reason: NotSearchable): NotSearchableText => {
  const words = wordsOf(reason);
  const blocking = blocksSearch(reason);

  return {
    kind: reason.kind,
    ...words,
    blocking,
    says: blocking
      ? `Not searchable: ${words.reason} — ${words.todo}.`
      : `Searches tell less apart: ${words.reason} — ${words.todo}.`,
  };
};
