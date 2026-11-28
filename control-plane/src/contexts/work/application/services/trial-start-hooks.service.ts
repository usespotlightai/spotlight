import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type {
  LifecycleHooksPort,
  PlannedHookDto,
} from '@work/application/ports/lifecycle-hooks.port';
import type { TaskViewsPort } from '@work/application/ports/task-views.port';
import type {
  TrialStartDecision,
  TrialStartHooksPort,
} from '@work/application/ports/trial-start-hooks.port';
import { leavesHooksUnanswered } from '@work/application/services/hooks-unanswered';
import type { DispatchRepository } from '@work/domain/repositories/dispatch.repository';

const NO_HOOKS: TrialStartDecision = {
  kind: 'allowed',
  sections: [],
  skipped: [],
};

const GONE = 'The trial or its task is gone, so the hook did not run.';

const noTrialFor = (
  planned: readonly PlannedHookDto[],
): TrialStartDecision => ({
  kind: 'allowed',
  sections: [],
  skipped: planned
    .filter((each) => !each.removed)
    .map(({ key }) => ({ hook: key, because: GONE })),
});

export class TrialStartHooks implements TrialStartHooksPort {
  constructor(
    private readonly dispatches: DispatchRepository,
    private readonly taskViews: TaskViewsPort,
    private readonly hooks: LifecycleHooksPort,
  ) {}

  async before(
    runId: string,
    until: Date,
    planned: readonly PlannedHookDto[],
  ): Promise<TrialStartDecision> {
    const trial = await this.dispatches.find(RunId.of(runId));

    if (trial?.subject.kind !== 'trial') {
      return noTrialFor(planned);
    }

    const view = await this.taskViews.of(trial.subject.taskId.value, runId);

    if (!view) {
      return noTrialFor(planned);
    }

    if (
      planned.length === 0 &&
      !(await this.hooks.listens(view.teamId, 'run.starting'))
    ) {
      return NO_HOOKS;
    }

    try {
      return await this.hooks.beforeReplayStart(view, until, planned);
    } catch (error) {
      if (leavesHooksUnanswered(error)) {
        return { kind: 'retry', because: error.message };
      }

      throw error;
    }
  }
}
