import type { ChangeMeasure } from '@insights/domain/value-objects/change-measure';

export const CONFIG_CHANGE_VERDICTS = Symbol('INSIGHTS_CONFIG_CHANGE_VERDICTS');

export interface ConfigChangeVerdictAsk {
  readonly workspaceId: string;
  readonly stationId: string;
  readonly pullRequest: string;
}

// Insights' verdict on a merged config pull request at a station (change-outcome):
// - unknown: no run took the change yet, or Insights has not linked it to the pull request;
// - measuring: Insights still collects the runs after it;
// - superseded: another change replaced it before Insights measured enough runs;
// - uncompared: Insights closed it, but could compare no measure;
// - measured: Insights compared the runs; each measure it compared, whether it got worse, and over how many runs before and after.
interface ComparedMeasureDto {
  readonly measure: ChangeMeasure;
  readonly worse: boolean;
  readonly runsBefore: number;
  readonly runsAfter: number;
}

export type ConfigChangeVerdictDto =
  | { readonly state: 'unknown' | 'measuring' | 'superseded' | 'uncompared' }
  | {
      readonly state: 'measured';
      readonly measures: readonly ComparedMeasureDto[];
    };

export interface ConfigChangeVerdictsPort {
  ofPullRequest(ask: ConfigChangeVerdictAsk): Promise<ConfigChangeVerdictDto>;
}
