import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { Money } from '@replays/domain/value-objects/money.vo';
import type { RubricVersion } from '@replays/domain/value-objects/rubric-version.vo';
import { itemAt } from '@shared-kernel/domain/item-at';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

// A calibration judges every run twice, to read the judge's agreement with itself (DOP-76); other replays judge a run once.
const CALIBRATION_JUDGINGS = 2;

// The sessions a calibration judges: its runs, each CALIBRATION_JUDGINGS times, and once the work each first run people sent back handed over (R11-P3-18). Which originals people sent back is read only as it starts, so every one is planned for.
export const calibrationJudgingsOf = (
  runs: number,
  originals: number,
): number => runs * CALIBRATION_JUDGINGS + originals;

// Older replays may predate judging being recorded (DOP-77): a price is read from the newest few only.
const PRICED_FROM_NEWEST = 3;

// One judging session a ledger recorded, by the run it judged; null when it judged no run alone, as a pair judging does.
export interface JudgeSession {
  readonly runId: RunId | null;
  readonly spent: Money;
}

// Sessions vary as runs do: a session is priced at the dearest but the top tenth, as a run is, never below the mean (R11-P1-83).
const SESSION_PRICE_QUANTILE = 0.9;

// What a session of a judge costs as a ceiling plans it, and on average, as an estimate expects it.
export interface JudgePrice {
  readonly perSession: Money;
  readonly mean: Money;
}

// What one judging session of the station's judge costs, from the sessions that judged one replay's runs.
const judgingPerSessionOf = (
  sessions: readonly Money[],
  currency: string,
): JudgePrice | null => {
  const priced = sessions
    .filter((each) => each.currency === currency)
    .sort((one, other) => one.amount - other.amount);
  const spent = priced.reduce(
    (sum, each) => sum.plus(each),
    Money.none(currency),
  );
  const dear = itemAt(
    priced,
    Math.ceil(SESSION_PRICE_QUANTILE * priced.length) - 1,
  );

  if (!dear || spent.amount <= 0) {
    return null;
  }

  const mean = spent.scaled(1, priced.length);

  return { perSession: mean.isWithin(dear) ? dear : mean, mean };
};

// The station's replays a judge's price may be read from.
export interface JudgePricing {
  // The replays of the live config.
  readonly live: readonly Replay[];
  // Every replay of the station, under any config.
  readonly station: readonly Replay[];
  // The live config's judge: what a session costs depends on it, not on the rest of the config.
  readonly judge: RubricVersion | null;
  // Who the team's judge is: a replay another judged prices it only until it has judged one here (R11-P1-83).
  readonly judgedBy: string | null;
  // The team's newest replays elsewhere that judge judged: a judge new to the station is priced by its own sessions there before another judge's here.
  readonly team?: readonly Replay[];
}

const newestFew = (replays: readonly Replay[]): readonly Replay[] =>
  [...replays]
    .sort((one, other) => other.startedAt.getTime() - one.startedAt.getTime())
    .slice(0, PRICED_FROM_NEWEST);

/**
 * The replays a judge's price is read from, in the order they are tried: the
 * newest of the live config, then the newest of the station's other configs
 * judged by the same judge, so a new config's first calibration is priced too
 * (R10-13). Those the team's judge judged come first, so a changed judge is
 * priced by its own sessions once it has any (R11-P1-83), then its sessions
 * elsewhere on the team, before another judge's sessions here.
 */
export const replaysPricingJudge = ({
  live,
  station,
  judge,
  judgedBy,
  team = [],
}: JudgePricing): readonly Replay[] => {
  const ofLive = new Set(live.map((each) => each.id.value));
  const ofJudge = (replays: readonly Replay[]): readonly Replay[] =>
    judgedBy === null
      ? replays
      : replays.filter((each) => each.judgedBy === judgedBy);
  const others = station.filter(
    (each) => !ofLive.has(each.id.value) && each.rubricVersion === judge,
  );
  const tried = [
    ...newestFew(ofJudge(live)),
    ...newestFew(ofJudge(others)),
    ...(judgedBy === null
      ? []
      : newestFew(team.filter((each) => each.judgedBy === judgedBy))),
    ...newestFew(live),
    ...newestFew(others),
  ];

  return tried.filter(
    (each, index) =>
      tried.findIndex((other) => other.id.equals(each.id)) === index,
  );
};

/**
 * What a session of the station's judge costs, priced the way its runs are:
 * from the first of those replays whose own runs it judged (R10-13). A
 * search's ledger also holds its candidates' and its pair judgings, which do
 * not price the judge of the replay read.
 */
export const judgingPriceOf = (
  pricing: JudgePricing,
  sessionsOf: (replay: Replay) => readonly JudgeSession[],
  currency: string,
): JudgePrice | null => {
  for (const replay of replaysPricingJudge(pricing)) {
    const runs = new Set(
      replay.entries.flatMap((each) => (each.run ? [each.run.value] : [])),
    );
    const price = judgingPerSessionOf(
      sessionsOf(replay)
        .filter((each) => each.runId !== null && runs.has(each.runId.value))
        .map((each) => each.spent),
      currency,
    );

    if (price) {
      return price;
    }
  }

  return null;
};

// What judging these many sessions costs, rounded up to the cent like every planned figure.
export const judgingCost = (perSession: Money, sessions: number): Money =>
  perSession.scaledUp(Math.max(0, sessions), 1).roundedUpToCent();

// The runs a run spend pays for at a run's price, so their judging is priced on the same runs.
export const runsPaidBy = (spend: Money, perRun: Money): number =>
  perRun.amount > 0 ? Math.ceil(spend.amount / perRun.amount - 1e-9) : 0;

/**
 * The share of a ceiling that judging takes when the ceiling pays for runs
 * and for judging them (R10-21): each run of perRun is judged sessionsPerRun
 * times at perSession. unjudged is the share of what is left for runs that
 * buys nothing judged, such as a search's agent runs. Zero until the judge is
 * priced, so judging is then only caught as it is spent.
 */
export const judgingShareOf = (input: {
  readonly perRun: Money;
  readonly perSession: Money | null;
  readonly sessionsPerRun: number;
  readonly unjudged?: number;
}): number => {
  const { perRun, perSession, sessionsPerRun } = input;

  if (
    !perSession?.sameCurrencyAs(perRun) ||
    perRun.amount <= 0 ||
    sessionsPerRun <= 0
  ) {
    return 0;
  }

  const judged =
    ((sessionsPerRun * perSession.amount) / perRun.amount) *
    (1 - (input.unjudged ?? 0));

  return judged / (1 + judged);
};

// The part of a ceiling kept for judging at that share, to the cent below, so runs never get less than their part.
export const judgingPartOf = (ceiling: Money, share: number): Money =>
  Money.of(
    Math.floor(ceiling.amount * Math.min(Math.max(share, 0), 1) * 100) / 100,
    ceiling.currency,
  );
