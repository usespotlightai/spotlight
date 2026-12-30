import { agentFeaturesOf } from '@lines/domain/services/station-features';
import { LineSearchPolicy } from '@lines/domain/value-objects/search-policy.vo';
import { ALL_CLAIMS } from '@lines/domain/value-objects/station-judge.vo';

type LineDefinitionStationKind = 'backlog' | 'work' | 'completed';

export type LineDefinitionJudge = {
  readonly claims: readonly string[];
  readonly passThreshold?: number;
  readonly mustHold?: readonly string[];
};

export type LineDefinitionAlert = {
  readonly measure: string;
  readonly risesBy?: number;
  readonly above?: number;
  readonly fallsBy?: number;
  readonly below?: number;
  readonly over: number;
};

type LineDefinitionSearchAgent = {
  readonly harness: string;
  readonly model?: string;
  readonly effort?: string;
};

export type LineDefinitionStationSearch = {
  readonly enabled?: boolean;
  readonly ceiling?: number;
  readonly period?: string;
  readonly onAlert?: boolean;
  readonly cooldown?: string;
  readonly agent?: LineDefinitionSearchAgent;
  readonly iterations?: number;
  readonly repeats?: number;
  readonly objective?: 'success' | 'cost';
  readonly requestsPerDay?: number;
  readonly keep?: readonly string[];
};

export const LINE_DEFINITION_STATION_DEFAULTS = {
  judgePassThreshold: ALL_CLAIMS,
} as const;

export const LINE_DEFINITION_SEARCH_DEFAULTS = {
  requestsPerDay: LineSearchPolicy.DEFAULT.requestsPerDay,
  catastropheMargin: LineSearchPolicy.DEFAULT.catastropheMargin,
  gateTasks: LineSearchPolicy.DEFAULT.gateTasks,
  gateWaitDays: LineSearchPolicy.DEFAULT.gateWaitDays,
} as const;

/** The search settings a station has when its search block leaves them out: what it inherits from the line's search block, or from the defaults when the line has none. */
export const stationSearchDefaultsOf = (
  line: LineDefinitionSearch | undefined,
): { readonly requestsPerDay: number } => ({
  requestsPerDay: (line
    ? LineSearchPolicy.of(line)
    : LineSearchPolicy.DEFAULT
  ).inheritedByStation().requestsPerDay,
});

/** The switches a station has when its definition leaves them out: one that runs an agent has every agent feature. */
export const stationSwitchDefaultsOf = (
  kind: LineDefinitionStationKind,
): {
  readonly diffs: boolean;
  readonly decisions: boolean;
  readonly memories: boolean;
} => agentFeaturesOf(kind);

export type LineDefinitionStation = {
  readonly key: string;
  readonly name: string;
  readonly kind: LineDefinitionStationKind;
  readonly color?: string;
  readonly description?: string;
  readonly harness?: string;
  readonly model?: string;
  readonly effort?: string;
  readonly profile?: string;
  readonly prompt?: string;
  readonly check?: string;
  readonly runners?: readonly string[];
  readonly diffs?: boolean;
  readonly decisions?: boolean;
  readonly memories?: boolean;
  readonly judge?: LineDefinitionJudge;
  readonly alerts: readonly LineDefinitionAlert[];
  readonly search?: LineDefinitionStationSearch;
  readonly tools: readonly string[];
  readonly skills: readonly string[];
  readonly passesTo: readonly string[];
  readonly ends: boolean;
};

export type LineDefinitionRepository = {
  readonly name: string;
  readonly image?: string;
  readonly setup?: string;
};

export type LineDefinitionReaction = {
  readonly happening: string;
  readonly from?: string;
  readonly to: string;
};

type LineDefinitionReviewSkips = {
  readonly spotlight?: boolean;
  readonly drafts?: boolean;
  readonly authors?: readonly string[];
};

export type LineDefinitionReviews = {
  readonly start?: 'opened' | 'mentioned';
  readonly mention?: string;
  readonly label?: string;
  readonly skip: LineDefinitionReviewSkips;
};

export type LineDefinitionReplayCheck = {
  readonly maxRegressions?: number;
  readonly ceiling?: number;
  readonly currency: string;
  readonly minGain: number;
};

export type LineDefinitionSearch = {
  readonly enabled?: boolean;
  readonly monthlyCeiling?: number;
  readonly canaryMonthlyCeiling?: number;
  readonly currency?: string;
  readonly ceiling?: number;
  readonly period?: string;
  readonly onAlert?: boolean;
  readonly cooldown?: string;
  readonly requestsPerDay?: number;
  readonly catastropheMargin?: number;
  readonly gateTasks?: number;
  readonly gateWaitDays?: number;
  readonly keep?: readonly string[];
};

export type LineDefinitionCanary = {
  readonly enabled?: boolean;
  readonly share?: number;
  readonly window?: string;
  readonly margin?: number;
  readonly harmMargin?: number;
  readonly onPass?: string;
};

export type LineDefinitionMaintenance = {
  readonly enabled: boolean;
  readonly station?: string;
  readonly maxOpen: number;
  readonly searchMaxOpen: number;
  readonly file: string;
  readonly search: string;
  readonly canary?: LineDefinitionCanary;
};

export type LineDefinitionSource = {
  readonly repository: string;
  readonly path: string;
};

type LineDefinitionWorkingCopies = {
  readonly store: string;
};

export type LineDefinition = {
  readonly key: string;
  readonly name: string;
  readonly role?: string;
  readonly repositories: readonly LineDefinitionRepository[];
  readonly runners?: readonly string[];
  readonly workingCopies?: LineDefinitionWorkingCopies;
  readonly warmSandboxes?: number;
  readonly defaultAssignee?: string;
  // The key of an agent of the team. It looks after each new task of the line that no other agent looks after.
  readonly defaultAgent?: string;
  readonly stations: readonly LineDefinitionStation[];
  readonly reactions: readonly LineDefinitionReaction[];
  readonly reviews?: LineDefinitionReviews;
  readonly replayCheck?: LineDefinitionReplayCheck;
  readonly search?: LineDefinitionSearch;
  readonly source?: LineDefinitionSource;
  readonly maintenance?: LineDefinitionMaintenance;
};
