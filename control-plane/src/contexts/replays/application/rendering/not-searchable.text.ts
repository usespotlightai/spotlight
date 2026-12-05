import {
  judgeLooserThanTeam,
  judgeStricterThanTeam,
  MORE_DECIDED,
  moreAcceptedTasks,
  offLiveFixes,
  oneSidedReading,
  sentBackSuccessOf,
  shortfallsFirst,
  tooFewSides,
} from '@replays/application/rendering/skip-advice';
import {
  type CalibrationShortfall,
  readsEitherSide,
} from '@replays/domain/services/replay-calibration';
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

// Each figure the reading decided on, those that fell short first.
const offLiveFigures = (reason: OffLive): string => {
  const { shortfalls, sidesRead } = reason;
  const figures: Readonly<Record<CalibrationShortfall, string | null>> = {
    success: shortfalls.includes('success')
      ? judgeStricterThanTeam(reason)
      : sidesRead.includes('accepted')
        ? `success on accepted first runs ${percent(reason.success)} (at least ${percent(reason.minSuccess)})`
        : null,
    'sent-back': shortfalls.includes('sent-back')
      ? judgeLooserThanTeam(reason)
      : sidesRead.includes('sent-back')
        ? `success on sent-back first runs ${percent(sentBackSuccessOf(reason))} (at most ${percent(reason.maxSentBackSuccess)})`
        : null,
    discordance: `A/A disagreement ${percent(reason.discordance)} (at most ${percent(reason.maxDiscordance)})`,
  };
  const oneSided = oneSidedReading(reason);
  const said = shortfallsFirst(shortfalls)
    .flatMap((each) => figures[each] ?? [])
    .join(', ');

  return oneSided === null ? said : `${said}; ${oneSided}`;
};

type Uncalibrated = Extract<
  NotSearchable,
  { readonly kind: 'replay-uncalibrated' }
>;

const uncalibratedWords = (
  reason: Uncalibrated,
): { readonly reason: string; readonly todo: string } => {
  const {
    tasks,
    minTasks,
    minSideTasks,
    uncorrectedTasks,
    sentBackTasks,
    pairedTasks,
    measured,
  } = reason;

  if (tasks < minTasks) {
    return {
      reason: `too few accepted tasks to calibrate: ${tasks} in the replay set, ${minTasks} needed`,
      todo: measured
        ? `${moreAcceptedTasks(tasks, minTasks)}, then start a calibration of the station`
        : `${moreAcceptedTasks(tasks, minTasks)}; once the replay set has ${minTasks}, the next search calibrates the station by itself`,
    };
  }
  if (!readsEitherSide({ uncorrectedTasks, sentBackTasks }, reason)) {
    return {
      reason: tooFewSides({
        tasks,
        uncorrected: uncorrectedTasks,
        sentBack: sentBackTasks,
        minTasks,
        minSideTasks,
      }),
      todo: measured
        ? `${MORE_DECIDED}, then start a calibration of the station`
        : `${MORE_DECIDED}; the next search then calibrates the station by itself`,
    };
  }
  if (measured && pairedTasks >= minTasks) {
    return {
      reason: `the last calibration read too few first runs on either side, accepted as they were or sent back; the replay set now has ${uncorrectedTasks} accepted and ${sentBackTasks} sent back`,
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
