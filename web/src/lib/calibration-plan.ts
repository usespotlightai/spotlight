import type { CalibrationPlanResponseDto } from '@/lib/api';
import { spentIn } from '@/lib/inbox';

type Money = { amount: number; currency: string };

const moneyOf = (money: Money): string => spentIn(money.amount, money.currency);

const counted = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`;

// What a calibration would replay and cost, judging within the ceiling, or what it needs over it, as a search's plan says it (R10-21).
export const calibrationPlanText = (
  plan: CalibrationPlanResponseDto,
): string => {
  const ceiling = moneyOf(plan.ceiling);
  const { resumes } = plan;

  if (resumes !== null) {
    return resumes.needed === null
      ? `Resumes the paused calibration: ${counted(resumes.runs, 'run', 'runs')} left.`
      : `Resumes the paused calibration: ${counted(resumes.runs, 'run', 'runs')} left, about ${moneyOf(resumes.needed)}.`;
  }

  const runs = `${counted(plan.tasks, 'task', 'tasks')}, ${counted(plan.repeats, 'repeat', 'repeats')}: ${plan.runs} runs`;

  if (plan.needed !== null) {
    return `Plan: ${runs}, about ${moneyOf(plan.needed)} with judging, over the ${ceiling} ceiling.`;
  }

  if (plan.perRun !== null && plan.paidRuns !== null) {
    return `Plan: ${runs} at about ${moneyOf(plan.perRun)} each; the ${ceiling} ceiling pays for ${plan.paidRuns} of them and judging.`;
  }

  if (plan.expected === null) {
    return `Plan: ${runs}, up to the ${ceiling} ceiling.`;
  }

  const judging =
    plan.judging === null
      ? 'judging not priced yet'
      : `${moneyOf(plan.judging)} to judge`;

  return `Plan: ${runs}, about ${moneyOf(plan.expected)} plus ${judging}, within the ${ceiling} ceiling.`;
};
