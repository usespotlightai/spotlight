import { t } from '@/lib/i18n';
import { formatPercent } from '@/lib/percent';

export const JUDGE_NOTE = t('stations.judge.theJudgeScoresEachReplay');

export const CLAIMS_LABEL = t('stations.judge.claims');

export const formatPassThreshold = (passThreshold: number): string =>
  passThreshold >= 1
    ? t('stations.judge.theQuestionAndEveryClaim')
    : t('stations.judge.theQuestionAndAtLeast', {
        passThreshold: formatPercent(passThreshold),
      });
