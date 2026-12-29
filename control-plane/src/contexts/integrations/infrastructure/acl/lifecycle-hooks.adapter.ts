import type { HooksListening } from '@integrations/application/services/hooks-listening.service';
import type { LifecycleHookTriggers } from '@integrations/application/services/lifecycle-hook-triggers.service';
import type { RunBeforeHooks } from '@integrations/application/services/run-before-hooks.service';
import type { HookDecision as FiredDecision } from '@integrations/domain/value-objects/hook-decision.vo';
import { HookEventFacts } from '@integrations/domain/value-objects/hook-event-facts.vo';
import { HookKey } from '@integrations/domain/value-objects/hook-key.vo';
import { HookOccurrenceKey } from '@integrations/domain/value-objects/hook-occurrence-key.vo';
import { TaskViewMapper } from '@integrations/infrastructure/acl/task-view.mapper';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import type {
  BeforeHookEvent,
  GatedHookEvent,
  HookDecision,
  LifecycleHooksPort,
  PlannedHookDto,
  PullRequestHookEvent,
  PushHookDecision,
  ReplayHookDecision,
  RunStartHookDecision,
  ToolUsedHookEvent,
} from '@work/application/ports/lifecycle-hooks.port';
import type { TaskViewDto } from '@work/application/ports/task-views.port';

const beforeFactsOf = (event: GatedHookEvent): HookEventFacts => {
  switch (event.on) {
    case 'tool.using':
      return HookEventFacts.of({
        on: event.on,
        tool: Tool.of(event.tool),
        inputs: event.inputs,
      });
    case 'handover.submitting':
      return HookEventFacts.of({
        on: event.on,
        to: event.to,
        note: event.note,
      });
    case 'pull-request.opening':
      return HookEventFacts.of({
        on: event.on,
        pullRequest:
          event.pullRequest === null
            ? null
            : PullRequestUrl.of(event.pullRequest),
        repository: Repository.of(event.repository),
        branch: event.branch,
        title: event.title,
        changed: event.changed,
        changedComplete: event.changedComplete,
      });
  }
};

const decisionOf = (decision: FiredDecision): HookDecision =>
  decision.denyReason === null
    ? { kind: 'allowed' }
    : { kind: 'denied', reason: decision.denyReason };

const startDecisionOf = (decision: FiredDecision): RunStartHookDecision =>
  decision.denyReason === null
    ? {
        kind: 'allowed',
        sections: decision.sections.map(({ hook, text }) => ({ hook, text })),
      }
    : { kind: 'denied', reason: decision.denyReason };

const replayDecisionOf = (decision: FiredDecision): ReplayHookDecision =>
  decision.denyReason === null
    ? {
        kind: 'allowed',
        sections: decision.sections.map(({ hook, text }) => ({ hook, text })),
        skipped: decision.skipped.map(({ hook, because }) => ({
          hook,
          because,
        })),
      }
    : { kind: 'denied', reason: decision.denyReason };

export class LifecycleHooks implements LifecycleHooksPort {
  constructor(
    private readonly listening: HooksListening,
    private readonly beforeHooks: RunBeforeHooks,
    private readonly triggers: LifecycleHookTriggers,
  ) {}

  listens(teamId: string, on: BeforeHookEvent['on']): Promise<boolean> {
    return this.listening.on(TeamId.of(teamId), on);
  }

  revisionOf(
    teamId: string,
    on: BeforeHookEvent['on'],
  ): Promise<string | null> {
    return this.listening.revisionOf(TeamId.of(teamId), on);
  }

  async beforePush(
    task: TaskViewDto,
    instance: PullRequestHookEvent,
    until: Date,
  ): Promise<PushHookDecision> {
    const decision = await this.beforeHooks.decide(
      TaskViewMapper.toView(task),
      beforeFactsOf(instance),
      until,
    );

    return {
      denial: decision.denyReason,
      afterFailure: decision.afterFailure,
    };
  }

  async before(
    task: TaskViewDto,
    instance: GatedHookEvent,
  ): Promise<HookDecision> {
    return decisionOf(
      await this.beforeHooks.decide(
        TaskViewMapper.toView(task),
        beforeFactsOf(instance),
        null,
      ),
    );
  }

  async beforeRunStart(
    task: TaskViewDto,
    until: Date,
  ): Promise<RunStartHookDecision> {
    return startDecisionOf(
      await this.beforeHooks.decide(
        TaskViewMapper.toView(task),
        HookEventFacts.of({ on: 'run.starting' }),
        until,
      ),
    );
  }

  async beforeReplayStart(
    task: TaskViewDto,
    until: Date,
    planned: readonly PlannedHookDto[],
  ): Promise<ReplayHookDecision> {
    return replayDecisionOf(
      await this.beforeHooks.decide(
        TaskViewMapper.toView(task),
        HookEventFacts.of({ on: 'run.starting' }),
        until,
        {
          kind: 'replay',
          planned: planned.map(({ key, definition, removed }) => ({
            key: HookKey.of(key),
            definition: removed ? null : definition,
          })),
        },
      ),
    );
  }

  async after(
    task: TaskViewDto,
    instance: ToolUsedHookEvent,
    occurrence: string,
  ): Promise<void> {
    await this.triggers.toolUsed(
      TaskViewMapper.toView(task),
      {
        on: instance.on,
        tool: Tool.of(instance.tool),
        inputs: instance.inputs,
        output: instance.output,
        failed: instance.failed,
      },
      HookOccurrenceKey.of(occurrence),
    );
  }
}
