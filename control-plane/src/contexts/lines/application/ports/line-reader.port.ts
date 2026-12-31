import type { StationKind } from '@lines/domain/entities/station.entity';
import type { RepositoryHost } from '@shared-kernel/domain/value-objects/repository.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export interface StationJudgeSummary {
  readonly claims: readonly string[];
  readonly passThreshold: number;
  readonly mustHold: readonly string[];
}

export interface StationAlertSummary {
  readonly measure: string;
  readonly risesBy: number | null;
  readonly above: number | null;
  readonly fallsBy: number | null;
  readonly below: number | null;
  readonly over: number;
}

interface SearchAgentSummary {
  readonly harness: string;
  readonly model: string | null;
  readonly effort: string | null;
}

export interface LineSearchSummary {
  readonly enabled: boolean;
  // Null when Spotlight sizes it from the line's live spend.
  readonly monthlyCeiling: number | null;
  // Null when left out: Spotlight sizes it to what the line's canaries need, within the line's search month.
  readonly canaryMonthlyCeiling: number | null;
  readonly currency: string;
  // Null when left out: Spotlight sizes each search's from what its plan prices.
  readonly ceiling: number | null;
  readonly period: string;
  readonly onAlert: boolean;
  readonly cooldown: string;
  readonly requestsPerDay: number;
  readonly catastropheMargin: number;
  readonly gateTasks: number;
  readonly gateWaitDays: number;
  readonly keep: readonly string[];
}

export interface SearchPolicySummary extends LineSearchSummary {
  readonly agent: SearchAgentSummary | null;
  readonly iterations: number | null;
  readonly repeats: number | null;
  readonly objective: string | null;
}

export interface StationSummary {
  readonly id: string;
  readonly key: string;
  readonly name: string;
  readonly position: number;
  readonly color: string;
  readonly description: string | null;
  readonly harness: string | null;
  readonly model: string | null;
  readonly effort: string | null;
  readonly agentPrompt: string | null;
  readonly judge: StationJudgeSummary | null;
  readonly alerts: readonly StationAlertSummary[];
  readonly search: SearchPolicySummary | null;
  readonly kind: StationKind;
  readonly skills: readonly string[];
  readonly tools: readonly string[];
  readonly passesTo: readonly string[];
  readonly ends: boolean;
}

interface ReactionSummary {
  readonly happening: string;
  readonly from: string | null;
  readonly to: string;
}

export interface LineSourceSummary {
  readonly repository: string;
  readonly path: string;
}

export interface LineReplayCheckSummary {
  readonly maxRegressions: number | null;
  // Null when left out: Spotlight sizes each check's and calibration's from what its plan prices.
  readonly ceiling: number | null;
  readonly currency: string;
  readonly minGain: number;
}

export interface RepositorySummary {
  readonly fullName: string;
  readonly host: RepositoryHost;
  readonly url: string;
}

export interface LineDetail {
  readonly id: string;
  readonly key: string;
  readonly name: string;
  readonly stations: readonly StationSummary[];
  readonly reactions: readonly ReactionSummary[];
  readonly repositories: readonly RepositorySummary[];
  readonly source: LineSourceSummary | null;
  readonly defaultAgent: string | null;
  readonly replayCheck: LineReplayCheckSummary | null;
  readonly search: LineSearchSummary;
}

export const LINE_READER = Symbol('LINE_READER');

export interface LineReaderPort {
  ofTeam(teamId: TeamId): Promise<LineDetail[]>;
}
