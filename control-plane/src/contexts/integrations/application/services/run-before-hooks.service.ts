import type {
  ConditionUndecided,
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

const IN_DOUBT_NOTES: Readonly<Record<ConditionUndecided, string>> = {
  failed:
    'The condition could not be evaluated, so the hook was asked. If an input can be missing, check for it first, as in has(event.inputs.sql).',
  neither:
    'The condition gave neither true nor false, so the hook was asked. Compare the value, as in event.inputs.force == true.',
};

interface AskedHook {
  readonly hook: ListeningHook;
  readonly written: Hook;
  // Why it was asked although its condition does not hold.
  readonly note: string | null;
}

const notedOn = (stepResult: StepResult, note: string | null): StepResult =>
  stepResult.trace === null || note === null
    ? stepResult
    : {
        ...stepResult,
        trace: {
          ...stepResult.trace,
          note: [note, stepResult.trace.note].filter(nonEmpty).join(' '),
        },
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
    let failed = false;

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
          return decision.withFailure();
        }

        failed = true;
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
          return decision.withFailure();
        }

        failed = true;
        continue;
      }

      if (condition === 'does-not-hold') {
        continue;
      }

      const note = condition === 'holds' ? null : IN_DOUBT_NOTES[condition];

      const unreplayable =
        scope.kind === 'replay'
          ? await this.steps.replayDenial(hook, task)
          : null;

      if (unreplayable !== null) {
        skipped.push(SkippedHook.of(hook.key, unreplayable));
        continue;
      }

      const decision = await this.ran(
        { hook, written: hook.written, note },
        instance,
        budget,
      );

      if (decision.denies) {
        return decision;
      }

      failed ||= decision.afterFailure;
      sections.push(...decision.sections);
    }

    const allowed = HookDecision.allowed(sections, skipped);

    return failed ? allowed.withFailure() : allowed;
  }

  private async ran(
    { hook, written, note }: AskedHook,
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

      await this.steps.traced(instance, notedOn(stepResult, note));
      earlier.push(stepResult.outcome);

      const failedBecause =
        stepResult.outcome.status === 'done'
          ? null
          : reasonOf(stepResult.outcome);

      if (failedBecause !== null && stepResult.denyReason === null) {
        this.logger.warn(
          {
            hook: hook.key.value,
            step: step.value,
            reason: failedBecause,
            ...(note === null ? {} : { askedBecause: note }),
          },
          'A hook before an event failed',
        );
      }

      const decision = written.decisionOn(step, {
        denyReason: stepResult.denyReason,
        failedBecause,
        askedBecause: note,
      });

      if (decision?.denies) {
        return stepResult.denyReason === null
          ? decision.withFailure()
          : decision;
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

    const allowed = HookDecision.allowed(section ? [section] : []);

    return failed ? allowed.withFailure() : allowed;
  }
}
