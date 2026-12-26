import { DIGEST_LIMITS } from '@maintenance/domain/aggregates/run-digest.aggregate';
import type {
  SpentCost,
  TrailCall,
  TrailSpend,
} from '@maintenance/domain/value-objects/run-trail';
import { startOf } from '@shared-kernel/domain/cut';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

export const UNNAMED_TOOL = 'Unnamed tool';

export const SHELL_KIND = 'execute';

const MICRO = 1_000_000;

export const CUT = ' …';

export const cut = (text: string, most: number): string =>
  text.length > most ? `${startOf(text, most - CUT.length)}${CUT}` : text;

export const toolOf = (call: TrailCall): string => {
  const tool = call.tool.trim();
  const server = call.server?.trim() ?? '';

  if (!nonEmpty(tool)) {
    return UNNAMED_TOOL;
  }

  return cut(nonEmpty(server) ? `${server}/${tool}` : tool, DIGEST_LIMITS.tool);
};

export const isTime = (at: Date): boolean => !Number.isNaN(at.getTime());

export const latestBySession = (
  spending: readonly TrailSpend[],
): Map<string, SpentCost | null> => {
  const latest = new Map<string, SpentCost | null>();

  for (const each of [...spending].sort(
    (a, b) => a.at.getTime() - b.at.getTime(),
  )) {
    latest.set(each.session, each.cost);
  }

  return latest;
};

export const isKnownCost = (
  cost: SpentCost | null | undefined,
): cost is SpentCost =>
  cost !== null &&
  cost !== undefined &&
  Number.isFinite(cost.amount) &&
  cost.amount >= 0 &&
  nonEmpty(cost.currency.trim());

export const costBetween = (
  spending: readonly TrailSpend[],
  from: Date,
  until: Date | null,
): SpentCost | null => {
  const timed = spending.filter((each) => isTime(each.at));
  const atEnd = latestBySession(
    until === null
      ? timed
      : timed.filter((each) => each.at.getTime() <= until.getTime()),
  );
  const before = latestBySession(
    timed.filter((each) => each.at.getTime() <= from.getTime()),
  );
  const sessions = [...atEnd.keys()];
  const ends = sessions.map((each) => atEnd.get(each));
  const starts = sessions.map((each) => before.get(each));

  if (
    sessions.length === 0 ||
    !ends.every(isKnownCost) ||
    !starts.every(isKnownCost)
  ) {
    return null;
  }

  const currencies = new Set([...ends, ...starts].map((each) => each.currency));
  const currency = firstOf([...currencies]);
  const sum = (costs: readonly SpentCost[]): number =>
    costs.reduce((total, each) => total + each.amount, 0);
  const amount =
    Math.round(Math.max(0, sum(ends) - sum(starts)) * MICRO) / MICRO;

  return currencies.size !== 1 ||
    currency === undefined ||
    !Number.isFinite(amount)
    ? null
    : { amount, currency };
};
