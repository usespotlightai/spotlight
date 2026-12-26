import {
  type JudgeDraftFacts,
  type JudgeDraftText,
  draftTakesOver,
  judgeDraftSentences,
  judgeDraftText,
} from '@replays/application/rendering/judge-draft.text';
import {
  againstBar,
  declinedClaimSaid,
  discordanceSaid,
  judgeLooserThanTeam,
  judgeStricterThanTeam,
  judgeUnstableAsked,
  judgeUnstableFigures,
  judgeUnstableSaid,
  leftOutText,
  MORE_DECIDED,
  moreMergedOrAcceptedTasks,
  NEEDS_SENT_BACK,
  offLiveFixes,
  oneSidedReading,
  SKIP_ADVICE,
  sentBackNeeded,
  sentBackLackSaid,
  shortfallsFirst,
  tooFewSides,
} from '@replays/application/rendering/skip-advice';
import type { CalibrationRetry } from '@replays/domain/services/calibration-stop';
import {
  type CalibrationShortfall,
  refusedOnSentBackSeen,
  sentBackLackOf,
  uncalibratedCauseOf,
} from '@replays/domain/services/replay-calibration';
import {
  blocksSearch,
  type NotSearchable,
  type Severity,
  severityOf,
} from '@replays/domain/services/station-searchability';
import type { DeclinedJudgeClaim } from '@replays/domain/value-objects/declined-judge-claim';
import type { Money } from '@replays/domain/value-objects/money.vo';

export interface NotSearchableText {
  readonly kind: NotSearchable['kind'];
  readonly reason: string;
  readonly todo: string;
  readonly blocking: boolean;
  readonly severity: Severity;
  // The ceiling a retry replays under, offered when the last calibration stopped short.
  readonly retryCeiling: Money | null;
  // What a person can take instead of a judge search while replays do not track live runs.
  readonly draft: JudgeDraftText | null;
  // Second verdicts on an unstable judge still to come: until they are in, its claims need no change. Zero on every other reason.
  readonly pendingJudgings: number;
}

const money = (amount: Money): string =>
  amount.currency === 'USD'
    ? `$${amount.amount.toFixed(2)}`
    : `${amount.amount.toFixed(2)} ${amount.currency}`;

interface Words {
  readonly reason: string;
  readonly todo: string;
  readonly retryCeiling?: Money;
  readonly draft?: JudgeDraftText;
}

const percent = (share: number): string => `${Math.round(share * 100)}%`;

const sentence = (clause: string): string =>
  `${clause.charAt(0).toUpperCase()}${clause.slice(1)}.`;

type OffLive = Extract<NotSearchable, { readonly kind: 'replay-off-live' }>;

const offLiveFigure = (
  reason: OffLive,
  shortfall: CalibrationShortfall,
): string => {
  switch (shortfall) {
    case 'success':
      return sentence(judgeStricterThanTeam(reason));
    case 'sent-back':
      return sentence(judgeLooserThanTeam(reason));
    case 'discordance': {
      const { figure, bar } = againstBar(
        reason.discordance,
        reason.maxDiscordance,
      );

      return `Two replays of a task disagree on ${figure} of tasks. Maximum: ${bar}.`;
    }
  }
};

// The drafted claim for the sent-back side is one Spotlight already tried and declined, so it is not proposed again (R11-P3-17).
const triedAlready = (
  draft: JudgeDraftFacts,
  declined: DeclinedJudgeClaim | null,
): boolean => {
  const claim = draft.draft.sentBack?.claim ?? null;

  return claim !== null && declined !== null && declined.claims.includes(claim);
};

// Each figure that fell short, then what Spotlight drafted for it (R11-P2-93, R11-P2-97).
const figureSentences = (
  reason: OffLive,
  shortfall: CalibrationShortfall,
  draft: JudgeDraftFacts | null,
  declined: DeclinedJudgeClaim | null,
): readonly string[] => [
  offLiveFigure(reason, shortfall),
  ...(declined && shortfall === 'sent-back'
    ? [declinedClaimSaid(declined)]
    : []),
  ...(draft && shortfall !== 'discordance'
    ? judgeDraftSentences(
        shortfall === 'sent-back' && triedAlready(draft, declined)
          ? { ...draft, proposable: false }
          : draft,
        shortfall,
      )
    : []),
];

// proposalWaits: a judge proposal for the station waits on the line's monthly search ceiling, so its wait says what to do instead of a fix by hand (R11-P3-57). A drafted change takes the place of the fix by hand for its figure, and comes before the wait. A claim Spotlight tried and declined is never asked for by hand (R11-P3-17).
const offLiveWords = (
  reason: OffLive,
  proposalWaits: boolean,
  draft: JudgeDraftFacts | null,
  declined: DeclinedJudgeClaim | null,
): Words => {
  const short = shortfallsFirst(reason.shortfalls).filter((each) =>
    reason.shortfalls.includes(each),
  );
  const figures = short.flatMap((each) =>
    figureSentences(reason, each, draft, declined),
  );
  const byHand = short.filter(
    (each) =>
      !(declined && each === 'sent-back') &&
      (!draft || each === 'discordance' || !draftTakesOver(draft, each)),
  );
  const oneSided = oneSidedReading(reason);

  return {
    reason:
      reason.shortfalls.length === 1 && refusedOnSentBackSeen(reason)
        ? 'The judge passed every sent-back task it saw.'
        : 'Replays of the live config don’t track live runs.',
    todo: [
      ...figures,
      ...(oneSided === null ? [] : [sentence(oneSided)]),
      ...leftOutText(reason),
      ...(proposalWaits || byHand.length === 0
        ? []
        : [`Please ${offLiveFixes(byHand)}. Then start a calibration again.`]),
    ].join(' '),
    ...(draft ? { draft: judgeDraftText(draft) } : {}),
  };
};

type Uncalibrated = Extract<
  NotSearchable,
  { readonly kind: 'replay-uncalibrated' }
>;

// A calibration that stopped short, retried under a ceiling that pays for it, or under a raised one (R11-P3-15, R11-P3-16).
const retryWords = ({
  stop,
  needed,
  retryCeiling,
}: CalibrationRetry): Words => ({
  reason:
    stop.kind === 'mispriced'
      ? `Runs cost ${money(stop.measured)}, not ${money(stop.planned)}; calibrating needs ${money(needed)}.`
      : `The calibration stopped at its ${money(stop.ceiling)} limit before it read enough tasks.`,
  todo: retryCeiling
    ? `Please calibrate again for about ${money(retryCeiling)}.`
    : `Please raise the replay_check ceiling to about ${money(needed)}.`,
  ...(retryCeiling ? { retryCeiling } : {}),
});

const uncalibratedWords = (
  reason: Uncalibrated,
  retry: CalibrationRetry | null,
): Words => {
  const {
    tasks,
    minTasks,
    minSideTasks,
    uncorrectedTasks,
    sentBackTasks,
    pairedTasks,
    measured,
    question,
  } = reason;

  const lack = uncalibratedCauseOf(reason, reason);

  if (lack === 'tasks') {
    const sentBack = sentBackLackOf(question, sentBackTasks, reason);
    const sentBackSaid = sentBack
      ? `${sentBackLackSaid(sentBack.tasks, sentBack.needed)} `
      : '';

    return {
      reason:
        'The replay set has too few merged or accepted tasks to calibrate.',
      todo: `${tasks} of ${minTasks} tasks needed. ${sentBackSaid}Please ${moreMergedOrAcceptedTasks(tasks, minTasks)}, ${measured ? 'then calibrate it' : 'and the next search calibrates it'}.`,
    };
  }
  if (lack === 'sent-back') {
    return {
      reason: NEEDS_SENT_BACK,
      todo: [
        sentBackNeeded(sentBackTasks, minSideTasks),
        ...leftOutText(reason),
      ].join(' '),
    };
  }
  if (lack === 'sides') {
    return {
      reason: 'Too few first runs at the station were decided to calibrate.',
      todo: `${sentence(
        tooFewSides({
          tasks,
          uncorrected: uncorrectedTasks,
          sentBack: sentBackTasks,
          minTasks,
          minSideTasks,
        }),
      )} Please ${MORE_DECIDED}. ${
        measured
          ? 'Then start a calibration of the station.'
          : 'The next search then calibrates the station by itself.'
      }`,
    };
  }
  if (lack === 'reading-sides') {
    return {
      reason:
        'The last calibration read too few first runs on either side, accepted as they were or sent back.',
      todo: [
        `The replay set now has ${uncorrectedTasks} accepted and ${sentBackTasks} sent back.`,
        ...leftOutText(reason),
        'Please start a calibration of the station.',
      ].join(' '),
    };
  }
  if (retry) {
    return retryWords(retry);
  }

  return {
    reason: 'Too few tasks were replayed twice to calibrate.',
    todo: `Tasks replayed twice: ${pairedTasks} of ${minTasks} needed. Please start a calibration of the station, or raise the ceiling of the line’s replay_check block.`,
  };
};

type Refused<K extends NotSearchable['kind']> = Extract<
  NotSearchable,
  { readonly kind: K }
>;

// The judge's own figures say why, then what helps, as the schedule's notice says them.
const judgeUnstableWords = (reason: Refused<'judge-unstable'>): Words => ({
  reason: judgeUnstableSaid(reason),
  todo: `${judgeUnstableFigures(reason, reason.claimFlips)} ${judgeUnstableAsked(reason)}`,
});

const noisyWords = (reason: Refused<'noisy'>): Words => {
  const [said, fix] = SKIP_ADVICE.noisy;

  return {
    reason: said,
    todo:
      reason.pairedTasks > 0
        ? `${discordanceSaid(reason.discordantTasks, reason.pairedTasks, reason.maxDiscordance)} ${fix}`
        : fix,
  };
};

const flakyWords = (reason: Refused<'flaky-checks'>): Words => {
  const [said, fix] = SKIP_ADVICE['flaky-checks'];

  return {
    reason: said,
    todo: `Calibration checked ${reason.rechecked} runs twice, and the check gave a different result for ${reason.flaky} of them. ${fix}`,
  };
};

const noHeadroomWords = (reason: Refused<'no-headroom'>): Words => ({
  reason:
    'The live config already does about as well as the best past runs on the replay set.',
  todo: `Replays given the accepted change succeeded ${percent(reason.gain)} more often on ${reason.answered} tasks (${percent(reason.low)} to ${percent(reason.high)}), so a change cannot show a gain in success. Please let a search aim at cost: set objective = "cost" in the search block of the line.`,
});

const clauseOf = (reason: string): string => {
  const said = `${reason.charAt(0).toLowerCase()}${reason.slice(1)}`;

  return /[.!?]$/.test(said) ? said : `${said}.`;
};

const runsOf = (count: number): string => (count === 1 ? 'run' : 'runs');

const noRunsWords = (reason: Refused<'no-runs-to-replay'>): Words => {
  const leftOut = reason.leftOut.reduce((sum, each) => sum + each.runs, 0);

  if (leftOut === 0) {
    return {
      reason: 'The station has no accepted runs to replay.',
      todo: 'Searches replay only the tasks that people accepted. Please accept work done at this station.',
    };
  }

  return {
    reason: 'The station has no runs Spotlight can replay.',
    todo: [
      ...reason.leftOut.map(
        (each, index) =>
          `${each.runs}${index === 0 ? ` of ${reason.recentRuns}` : ''} ${index === 0 ? runsOf(reason.recentRuns) : runsOf(each.runs)}: ${clauseOf(each.reason)}`,
      ),
      ...(leftOut < reason.recentRuns
        ? ['Please accept work done at this station.']
        : []),
    ].join(' '),
  };
};

const wordsOf = (
  reason: NotSearchable,
  retry: CalibrationRetry | null,
  proposalWaits: boolean,
  draft: JudgeDraftFacts | null,
  declined: DeclinedJudgeClaim | null,
): Words => {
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
      return noRunsWords(reason);
    case 'replay-off-live':
      return offLiveWords(reason, proposalWaits, draft, declined);
    case 'replay-uncalibrated':
      return uncalibratedWords(reason, retry);
    case 'judge-unstable':
      return judgeUnstableWords(reason);
    case 'noisy':
      return noisyWords(reason);
    case 'flaky-checks':
      return flakyWords(reason);
    case 'no-headroom':
      return noHeadroomWords(reason);
    case 'awaiting-live-runs':
      return {
        reason: 'The live config is new and has too few live runs yet.',
        todo: `The next search calibrates the station once ${reason.needed} live runs end (${reason.runs} so far).`,
      };
  }
};

// retry: set when the station's last calibration stopped short; proposalWaits: a judge proposal waits on the line's monthly search ceiling; draft: what Spotlight drafted from a reading off live; declined: a claim for the sent-back side Spotlight already tried and declined.
export const notSearchableText = (
  reason: NotSearchable,
  retry: CalibrationRetry | null = null,
  proposalWaits = false,
  draft: JudgeDraftFacts | null = null,
  declined: DeclinedJudgeClaim | null = null,
): NotSearchableText => {
  const {
    retryCeiling,
    draft: drafted,
    ...words
  } = wordsOf(reason, retry, proposalWaits, draft, declined);

  return {
    kind: reason.kind,
    ...words,
    blocking: blocksSearch(reason),
    severity: severityOf(reason),
    retryCeiling: retryCeiling ?? null,
    draft: drafted ?? null,
    pendingJudgings:
      reason.kind === 'judge-unstable' ? (reason.pending ?? 0) : 0,
  };
};
