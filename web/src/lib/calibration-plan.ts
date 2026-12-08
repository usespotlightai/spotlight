import type { CalibrationPlanResponseDto } from '@/lib/api';
import { spentIn } from '@/lib/inbox';

type Money = { amount: number; currency: string };

const moneyOf = (money: Money): string => spentIn(money.amount, money.currency);

const counted = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`;

// What a calibration would replay and cost, judging on top of the ceiling, as a search's plan says it.
export const calibrationPlanText = (
  plan: CalibrationPlanResponseDto,
): string => {
  const ceiling = moneyOf(plan.ceiling);
  const cost =
    plan.expected === null
      ? `up to the ${ceiling} ceiling`
      : `about ${moneyOf(plan.expected)} of the ${ceiling} ceiling`;
  const judging =
    plan.judging === null
      ? 'judging not priced yet'
      : `plus ${moneyOf(plan.judging)} to judge`;

  return `Plan: ${counted(plan.tasks, 'task', 'tasks')}, ${counted(plan.repeats, 'repeat', 'repeats')}: ${plan.runs} runs, ${cost}, ${judging}.`;
};
