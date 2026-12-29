import type { StationSearchResponseDto } from '@/lib/api';
import { costTick } from '@/lib/chart';
import { t } from '@/lib/i18n';
import type { TooltipNote } from '@/lib/tooltip-note';

type SearchObjective = NonNullable<StationSearchResponseDto['objective']>;

const OBJECTIVES: Record<SearchObjective, string> = {
  success: t('stations.searchPolicy.objectiveSuccess'),
  cost: t('stations.searchPolicy.objectiveCost'),
};

export type SearchPolicy = StationSearchResponseDto;

const UNITS: Readonly<Record<string, (count: number) => string>> = {
  m: (count) => t('stations.searchPolicy.minutes', { count }),
  h: (count) => t('stations.searchPolicy.hours', { count }),
  d: (count) => t('stations.searchPolicy.days', { count }),
};

const SPOTLIGHT_PICKS = t('stations.searchPolicy.spotlightPicks');

export const durationWords = (written: string): string => {
  const [, amount, unit] = /^(\d+)([mhd])$/.exec(written) ?? [];
  const wordsOf = unit ? UNITS[unit] : undefined;

  return amount && wordsOf ? wordsOf(Number(amount)) : written;
};

const agentOf = (agent: SearchPolicy['agent']): string =>
  agent
    ? [agent.harness, agent.model, agent.effort].filter(Boolean).join(', ')
    : SPOTLIGHT_PICKS;

export const searchCost = (policy: SearchPolicy): string =>
  policy.ceiling === null
    ? t('stations.searchPolicy.ceilingFromPlan')
    : t('stations.searchPolicy.ceilingPerSearch', {
        ceiling: costTick(policy.ceiling, policy.currency),
      });

export const searchPolicyNote = (policy: SearchPolicy): TooltipNote => ({
  body: t('stations.searchPolicy.hint'),
  rows: [
    [
      t('stations.searchPolicy.lineCeiling'),
      policy.monthlyCeiling === null
        ? t('stations.searchPolicy.ceilingFromLiveSpend')
        : t('stations.searchPolicy.ceilingPerMonth', {
            monthlyCeiling: costTick(policy.monthlyCeiling, policy.currency),
          }),
    ],
    [
      t('stations.searchPolicy.afterAlert'),
      policy.onAlert
        ? t('stations.searchPolicy.startsSearch')
        : t('stations.searchPolicy.startsNoSearch'),
    ],
    [t('stations.searchPolicy.cooldown'), durationWords(policy.cooldown)],
    [t('stations.searchPolicy.agent'), agentOf(policy.agent)],
    [
      t('stations.searchPolicy.iterations'),
      policy.iterations?.toString() ?? SPOTLIGHT_PICKS,
    ],
    [
      t('stations.searchPolicy.repeats'),
      policy.repeats?.toString() ?? SPOTLIGHT_PICKS,
    ],
    [
      t('stations.searchPolicy.objective'),
      policy.objective
        ? OBJECTIVES[policy.objective]
        : t('stations.searchPolicy.stationHealthPicks'),
    ],
    ...(policy.keep.length > 0
      ? [[t('stations.searchPolicy.keep'), policy.keep.join(', ')] as const]
      : []),
  ],
});
