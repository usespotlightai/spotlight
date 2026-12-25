import type {
  HookEventInstance,
  HookRuntimePort,
  ListeningHook,
  PlannedHookDefinition,
  StepResult,
} from '@integrations/application/ports/hook-runtime.port';
import type { RunAttemptsPort } from '@integrations/application/ports/run-attempts.port';
import type { TaskView } from '@integrations/application/ports/tasks-for-hooks.port';
import { hookMatching } from '@integrations/application/services/hook-matching';
import type { HookSteps } from '@integrations/application/services/hook-steps.service';
import type { HookBrief } from '@integrations/domain/value-objects/hook-brief.vo';
import { HookDecision } from '@integrations/domain/value-objects/hook-decision.vo';
import type { HookEventFacts } from '@integrations/domain/value-objects/hook-event-facts.vo';
import {
  HookFailure,
  type HookFailureCode,
} from '@integrations/domain/value-objects/hook-failure.vo';
import { HookOccurrenceKey } from '@integrations/domain/value-objects/hook-occurrence-key.vo';
import type { HookStepName } from '@integrations/domain/value-objects/hook-step-name.vo';
import type { HookStepOutcome } from '@integrations/domain/value-objects/hook-step-outcome.vo';
import type {
  Hook,
  StepFailed,
} from '@integrations/domain/value-objects/hook.vo';
import { SkippedHook } from '@integrations/domain/value-objects/skipped-hook.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { textOfError } from '@shared-kernel/application/services/text-of-error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

const reasonOf = (outcome: HookStepOutcome): string =>
  outcome.status === 'failed' ? outcome.reason : 'had no answer in time';

const codeOf = (outcome: HookStepOutcome): HookFailureCode =>
  outcome.status === 'failed' ? outcome.code : 'timeout';

const errored = (name: HookStepName, error: unknown): StepResult => {
  const failure = HookFailure.errored(textOfError(error));

  return {
    outcome: {
      name,
      status: 'failed',
      code: failure.code,
      reason: failure.reason,
      output: null,
    },
    denyReason: null,
    trace: null,
  };
};

export type HookScope =
  | { readonly kind: 'run' }
  | {
      readonly kind: 'replay';
      readonly planned: readonly PlannedHookDefinition[];
    };

const IN_RUN: HookScope = { kind: 'run' };

export class RunBeforeHooks {
  constructor(
    private readonly runtime: HookRuntimePort,
    private readonly steps: HookSteps,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
    private readonly attempts: RunAttemptsPort,
  ) {}

  async decide(
    task: TaskView,
    event: HookEventFacts,
    until: Date | null = null,
    scope: HookScope = IN_RUN,
  ): Promise<HookDecision> {
    const { on } = event;
    const instance: HookEventInstance = {
      on,
      occurrence: HookOccurrenceKey.of(this.ids.generate()),
      at: this.clock.now(),
      task,
      run: task.runId ? await this.attempts.currentOf(task.runId) : null,
      event,
      firing: null,
    };
    const budget = HookDecision.budgetFrom(instance.at, until);
    const sections: HookBrief[] = [];
    const skipped: SkippedHook[] = [];

    const listening = await this.runtime.listening(
      task.teamId,
      on,
      scope.kind === 'replay' ? scope.planned : [],
    );

    for (const hook of listening) {
      if (nonEmpty(hook.broken) || !hook.written) {
        this.logger.warn(
          { hook: hook.key.value, reason: hook.broken },
          'A hook no longer reads as it was written',
        );

        if (scope.kind === 'replay') {
          skipped.push(
            SkippedHook.of(
              hook.key,
              `The hook is broken. Reason: ${hook.broken ?? 'it has no definition'}`,
            ),
          );
          continue;
        }

        const decision = HookDecision.onBrokenHook(
          hook.key.value,
          hook.broken ?? '',
          hook.blocks,
        );

        if (decision.denies) {
          return decision;
        }

        continue;
      }

      const condition = hookMatching(this.runtime, hook, instance);

      if (typeof condition === 'object') {
        this.logger.warn(
          { hook: hook.key.value, reason: condition.unanswered },
          'The condition of a hook had no answer',
        );

        if (scope.kind === 'replay') {
          skipped.push(
            SkippedHook.of(
              hook.key,
              `The condition of the hook ${condition.unanswered}.`,
            ),
          );
          continue;
        }

        const decision = HookDecision.onUnansweredCondition(
          hook.key.value,
          condition.unanswered,
          hook.blocks,
        );

        if (decision.denies) {
          return decision;
        }

        continue;
      }

      if (condition !== 'holds') {
        continue;
      }

      const unreplayable =
        scope.kind === 'replay'
          ? await this.steps.replayDenial(hook, task)
          : null;

      if (unreplayable !== null) {
        skipped.push(SkippedHook.of(hook.key, unreplayable));
        continue;
      }

      const decision = await this.ran(hook, hook.written, instance, budget);

      if (decision.denies) {
        return decision;
      }

      sections.push(...decision.sections);
    }

    return HookDecision.allowed(sections, skipped);
  }

  private async ran(
    hook: ListeningHook,
    written: Hook,
    instance: HookEventInstance,
    budget: Date,
  ): Promise<HookDecision> {
    const deadline = written.deadlineFrom(this.clock.now(), budget);
    const earlier: HookStepOutcome[] = [];
    let failed: StepFailed | null = null;

    for (const { name: step } of written.steps) {
      const stepResult = await this.steps
        .take({
          hook,
          step,
          instance,
          earlier,
          resuming: null,
          deadline,
          waitMode: 'wait',
        })
        .catch((error: unknown) => errored(step, error));

      await this.steps.traced(instance, stepResult);
      earlier.push(stepResult.outcome);

      const failedBecause =
        stepResult.outcome.status === 'done'
          ? null
          : reasonOf(stepResult.outcome);

      if (failedBecause !== null && stepResult.denyReason === null) {
        this.logger.warn(
          { hook: hook.key.value, step: step.value, reason: failedBecause },
          'A hook before an event failed',
        );
      }

      const decision = written.decisionOn(step, {
        denyReason: stepResult.denyReason,
        failedBecause,
      });

      if (decision?.denies) {
        return decision;
      }

      if (stepResult.outcome.status !== 'done') {
        failed = { step, code: codeOf(stepResult.outcome) };
        break;
      }
    }

    const section = written.briefingFrom(
      this.runtime.briefed(hook, instance, earlier),
      failed,
    );

    return HookDecision.allowed(section ? [section] : []);
  }
}
