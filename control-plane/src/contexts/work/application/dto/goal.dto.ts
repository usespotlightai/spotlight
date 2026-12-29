import type { GoalTaskState } from '@work/application/ports/goal-progress.port';
import {
  GOAL_STATES,
  type GoalState,
} from '@work/domain/lifecycles/goal.lifecycle';

export const GOAL_STATE_NAMES = GOAL_STATES;

export interface GoalTermsDto {
  readonly doneWhen: string;
  readonly lineIds: readonly string[];
  readonly budgetDollars: number;
}

export interface GoalTaskDto {
  readonly id: string;
  readonly title: string;
  readonly lineId: string;
  readonly stationId: string;
  readonly state: GoalTaskState;
  readonly openPullRequests: readonly string[];
}

export interface GoalDto {
  readonly id: string;
  readonly agentId: string;
  readonly chatId: string;
  readonly runId: string;
  readonly title: string;
  readonly state: GoalState;
  readonly terms: GoalTermsDto;
  readonly wantedTerms: GoalTermsDto | null;
  readonly plan: string;
  readonly report: string | null;
  readonly approvedById: string | null;
  readonly proposedAt: Date;
  readonly endedAt: Date | null;
  readonly spentDollars: number;
  readonly unpricedRuns: number;
  readonly tasks: readonly GoalTaskDto[];
  readonly canDecide: boolean;
}
