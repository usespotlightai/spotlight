import type { CalibrationPlanResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';
import { spentIn } from '@/lib/inbox';

type Money = { amount: number; currency: string };

const moneyOf = (money: Money): string => spentIn(money.amount, money.currency);

// What a calibration would replay and cost, judging within the ceiling, or what it needs over it, as a search's plan says it (R10-21).
export const calibrationPlanText = (
  plan: CalibrationPlanResponseDto,
): string => {
  const ceiling = moneyOf(plan.ceiling);
  const { resumes } = plan;

  if (resumes !== null) {
    return resumes.needed === null
      ? t('stations.calibrationPlan.resumes', {
          count: resumes.runs,
        })
      : t('stations.calibrationPlan.resumesFor', {
          count: resumes.runs,
          needed: moneyOf(resumes.needed),
        });
  }

  const replays = t('stations.calibrationPlan.replays', {
    tasks: t('stations.calibrationPlan.taskCount', { count: plan.tasks }),
    repeats: t('stations.calibrationPlan.repeatCount', { count: plan.repeats }),
    count: plan.runs,
  });

  if (plan.needed !== null) {
    return t('stations.calibrationPlan.planOverTheCeiling', {
      replays,
      needed: moneyOf(plan.needed),
      ceiling,
    });
  }

  if (plan.perRun !== null && plan.paidRuns !== null) {
    return t('stations.calibrationPlan.planPaidInPart', {
      replays,
      perRun: moneyOf(plan.perRun),
      ceiling,
      paidRuns: plan.paidRuns,
    });
  }

  if (plan.expected === null) {
    return t('stations.calibrationPlan.planWithoutPrice', { replays, ceiling });
  }

  const priced = { replays, expected: moneyOf(plan.expected), ceiling };

  return plan.judging === null
    ? t('stations.calibrationPlan.planWithJudgingNotPriced', priced)
    : t('stations.calibrationPlan.planWithJudging', {
        ...priced,
        judging: moneyOf(plan.judging),
      });
};
