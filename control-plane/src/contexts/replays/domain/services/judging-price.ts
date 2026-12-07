import { Money } from '@replays/domain/value-objects/money.vo';

// A calibration judges every run twice, to read the judge's agreement with itself (DOP-76); other replays judge a run once.
export const CALIBRATION_JUDGINGS = 2;

// What one judging session of the station's judge cost: the mean of the sessions that judged one replay's runs.
export const judgingPerSessionOf = (
  sessions: readonly Money[],
  currency: string,
): Money | null => {
  const priced = sessions.filter((each) => each.currency === currency);
  const spent = priced.reduce(
    (sum, each) => sum.plus(each),
    Money.none(currency),
  );

  return priced.length > 0 && spent.amount > 0
    ? spent.scaled(1, priced.length)
    : null;
};

// What judging these many sessions costs, rounded up to the cent like every planned figure.
export const judgingCost = (perSession: Money, sessions: number): Money =>
  perSession.scaledUp(Math.max(0, sessions), 1).roundedUpToCent();

// The runs a run spend pays for at a run's price, so their judging is priced on the same runs.
export const runsPaidBy = (spend: Money, perRun: Money): number =>
  perRun.amount > 0 ? Math.ceil(spend.amount / perRun.amount - 1e-9) : 0;
