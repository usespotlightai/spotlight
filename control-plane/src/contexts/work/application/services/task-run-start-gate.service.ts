import {
  type RunStartGate,
  type StartDecision,
  StartGateUnavailableError,
  type StartingRun,
} from '@runs/application/ports/run-start-gates.port';
import type {
  LifecycleHooksPort,
  RunStartHookDecision,
} from '@work/application/ports/lifecycle-hooks.port';
import type { TaskViewsPort } from '@work/application/ports/task-views.port';
import { leavesHooksUnanswered } from '@work/application/services/hooks-unanswered';
import { WorkRequesters } from '@work/application/services/work-requesters';

const ALLOWED: StartDecision = {
  kind: 'allowed',
  sections: [],
  skipped: null,
};

const startDecisionOf = (decision: RunStartHookDecision): StartDecision =>
  decision.kind === 'allowed'
    ? {
        kind: 'allowed',
        sections: decision.sections.map(({ hook, text }) => ({ hook, text })),
        skipped: null,
      }
    : decision;

export class TaskRunStartGate implements RunStartGate {
  readonly owner = WorkRequesters.owner;

  constructor(
    private readonly taskViews: TaskViewsPort,
    private readonly hooks: LifecycleHooksPort,
  ) {}

  async mayStart(run: StartingRun, until: Date): Promise<StartDecision> {
    const taskId = WorkRequesters.taskOf(run.requester);

    if (!taskId) {
      return ALLOWED;
    }

    const view = await this.taskViews.of(taskId.value, run.runId.value);

    if (!view) {
      return ALLOWED;
    }

    try {
      return startDecisionOf(await this.hooks.beforeRunStart(view, until));
    } catch (error) {
      if (leavesHooksUnanswered(error)) {
        throw new StartGateUnavailableError(error.message);
      }

      throw error;
    }
  }
}
