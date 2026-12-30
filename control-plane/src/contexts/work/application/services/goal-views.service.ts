import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { GoalDto, GoalTermsDto } from '@work/application/dto/goal.dto';
import {
  type GoalProgressPort,
  type GoalWork,
} from '@work/application/ports/goal-progress.port';
import type { WorkAccess } from '@work/application/services/work-access.service';
import type { Goal } from '@work/domain/aggregates/goal.aggregate';
import type { GoalRepository } from '@work/domain/repositories/goal.repository';
import { goalTaskState } from '@work/domain/services/goal-task-standing';
import { GoalId } from '@work/domain/value-objects/goal-id.vo';
import type { GoalTerms } from '@work/domain/value-objects/goal-terms.vo';

const termsDto = (terms: GoalTerms): GoalTermsDto => ({
  doneWhen: terms.doneWhen.value,
  lineIds: terms.lines.map((each) => each.value),
  budgetDollars: terms.budget.dollars,
});

const shown = (
  goal: Goal,
  progress: GoalWork,
  canDecide: boolean,
): GoalDto => ({
  id: goal.id.value,
  agentId: goal.agent.value,
  chatId: goal.chatId.value,
  runId: goal.proposedBy.value,
  title: goal.title.value,
  state: goal.state,
  terms: termsDto(goal.terms),
  wantedTerms: goal.wantedTerms && termsDto(goal.wantedTerms),
  plan: goal.plan.value,
  report: goal.report?.value ?? null,
  approvedById: goal.approvedBy?.value ?? null,
  proposedAt: goal.proposedAt,
  endedAt: goal.endedAt,
  spentDollars: progress.spentDollars,
  unpricedRuns: progress.unpricedRuns,
  tasks: progress.tasks.map((each) => ({
    id: each.id,
    title: each.title,
    lineId: each.lineId,
    stationId: each.stationId,
    state: goalTaskState(each),
    openPullRequests: each.openPullRequests,
  })),
  canDecide,
});

// The goals of a team, for those who can see its tasks.
export class GoalViews {
  constructor(
    private readonly goals: GoalRepository,
    private readonly progress: GoalProgressPort,
    private readonly access: WorkAccess,
  ) {}

  async ofTeam(team: string, viewer: string): Promise<GoalDto[]> {
    const teamId = TeamId.of(team);
    const standing = await this.access.standingOn(teamId, UserId.of(viewer));

    if (!standing.seesTasks) {
      return [];
    }

    const goals = await this.goals.ofTeam(teamId);
    const progress = await this.progress.ofEach(goals.map((each) => each.id));

    return goals.flatMap((goal) => {
      const made = progress.get(goal.id.value);

      return made ? [shown(goal, made, standing.actsOnTasks)] : [];
    });
  }

  async one(team: string, id: string, viewer: string): Promise<GoalDto | null> {
    const goal = await this.goals.find(GoalId.of(id));

    if (goal?.teamId.value !== team) {
      return null;
    }

    const standing = await this.access.standingOn(
      goal.teamId,
      UserId.of(viewer),
    );

    return standing.seesTasks
      ? shown(goal, await this.progress.of(goal.id), standing.actsOnTasks)
      : null;
  }
}
