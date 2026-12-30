import { SEARCH_OBJECTIVES as STATION_SEARCH_OBJECTIVES } from '@lines/domain/value-objects/search-policy.vo';
import { StationColor } from '@lines/domain/value-objects/station-color.vo';
import type { SearchableField } from '@shared-kernel/domain/value-objects/searchable-field';

export type AlertMeasureView =
  | 'sent_back_rate'
  | 'accepted_rate'
  | 'checks_failed_rate'
  | 'failed_rate'
  | 'merged_rate'
  | 'cost_per_run';

export type SearchObjectiveView = 'success' | 'cost';

export const SEARCH_OBJECTIVES: readonly SearchObjectiveView[] =
  STATION_SEARCH_OBJECTIVES;

export const PLAIN_STATION_COLOR: string = StationColor.plain().value;

export type StationKindView = 'backlog' | 'work' | 'completed';

interface StationJudgeView {
  readonly claims: readonly string[];
  readonly passThreshold: number;
  readonly mustHold: readonly string[];
  readonly rubricVersion: string;
}

interface SearchAgentView {
  readonly harness: string;
  readonly model: string | null;
  readonly effort: string | null;
}

export interface SearchPolicyView {
  readonly enabled: boolean;
  // Null when Spotlight sizes it from the line's live spend.
  readonly monthlyCeiling: number | null;
  // Null when Spotlight sizes it to what the line's canaries need, within the line's search month.
  readonly canaryMonthlyCeiling: number | null;
  readonly currency: string;
  readonly ceiling: number;
  // True when the ceiling is left out: Spotlight sizes each search's from what its plan prices.
  readonly ceilingSized: boolean;
  // True when the station's own search block writes the ceiling.
  readonly ceilingOnStation: boolean;
  readonly period: string;
  readonly periodMilliseconds: number;
  readonly onAlert: boolean;
  readonly cooldown: string;
  readonly cooldownMilliseconds: number;
  readonly agent: SearchAgentView | null;
  readonly iterations: number | null;
  readonly repeats: number | null;
  readonly objective: SearchObjectiveView | null;
  readonly requestsPerDay: number;
  readonly catastropheMargin: number;
  readonly gateTasks: number;
  readonly gateWaitDays: number;
  readonly keep: readonly SearchableField[];
}

export interface StationAlertView {
  readonly measure: AlertMeasureView;
  readonly risesBy: number | null;
  readonly above: number | null;
  readonly fallsBy: number | null;
  readonly below: number | null;
  readonly over: number;
}

export interface StationView {
  readonly id: string;
  readonly key: string;
  readonly name: string;
  readonly kind: StationKindView;
  readonly position: number;
  readonly color: string;
  readonly description: string | null;
  readonly passesTo: readonly string[];
  readonly ends: boolean;
  readonly harness: string | null;
  readonly model: string | null;
  readonly effort: string | null;
  readonly profile: string | null;
  readonly agentPrompt: string | null;
  readonly check: string | null;
  readonly runners: readonly string[];
  readonly diffs: boolean;
  readonly decisions: boolean;
  readonly memories: boolean;
  readonly judge: StationJudgeView | null;
  readonly alerts: readonly StationAlertView[];
  readonly search: SearchPolicyView | null;
  readonly tools: readonly string[];
  readonly skills: readonly string[];
}

interface LineRepositoryView {
  readonly repository: string;
  readonly setup: string | null;
}

interface ReviewPolicyView {
  readonly start: 'opened' | 'mentioned';
  readonly mention: string;
  readonly label: string;
  readonly skip: {
    readonly spotlight: boolean;
    readonly drafts: boolean;
    readonly authors: readonly string[];
  };
}

interface ReplayCheckView {
  // Null: sized to the station's A/A noise.
  readonly maxRegressions: number | null;
  readonly ceiling: number;
  // True when the ceiling is left out: Spotlight sizes each check's and calibration's from what its plan prices.
  readonly ceilingSized: boolean;
  readonly currency: string;
  readonly minGain: number;
}

interface CanaryView {
  readonly enabled: boolean;
  readonly share: number;
  readonly window: string;
  readonly windowMilliseconds: number;
  readonly margin: number;
  readonly harmMargin: number;
  readonly onPass: string;
}

interface MaintenanceView {
  readonly enabled: boolean;
  readonly station: string | null;
  readonly maxOpen: number;
  readonly searchMaxOpen: number;
  readonly file: 'ask' | 'automatic';
  readonly search: 'ask' | 'automatic';
  readonly canary: CanaryView;
  readonly needsStation: boolean;
  // What a person should know about the maintenance station, as when it cannot open a pull request itself.
  readonly warning: string | null;
  // How the maintenance station's tasks reach a pull request; null while maintenance is off or has no station.
  readonly delivers: 'itself' | 'passing-on' | 'never' | null;
  // How a maintenance task at each work station can end in a pull request.
  readonly deliveries: readonly StationDeliveryView[];
}

interface StationDeliveryView {
  readonly station: string;
  readonly delivers: 'itself' | 'passing-on' | 'never';
  readonly note: string | null;
}

interface ReactionView {
  readonly happening: string;
  readonly from: string | null;
  readonly to: string;
}

export interface LineView {
  readonly id: string;
  readonly workspaceId: string;
  readonly teamId: string;
  readonly key: string;
  readonly name: string;
  readonly role: string | null;
  readonly runners: readonly string[];
  readonly workingCopies: { readonly store: string } | null;
  readonly warmSandboxes: number;
  readonly defaultAssignee: string | null;
  // The key of an agent, which its team may not have.
  readonly defaultAgent: string | null;
  readonly image: string | null;
  readonly repositories: readonly LineRepositoryView[];
  readonly reviews: ReviewPolicyView | null;
  readonly replayCheck: ReplayCheckView;
  readonly maintenance: MaintenanceView;
  readonly source: {
    readonly repository: string;
    readonly path: string;
  } | null;
  readonly reactions: readonly ReactionView[];
  readonly stations: readonly StationView[];
}
