import type { ToolCallInputs } from '@integrations/application/dto/declared-tool.dto';
import type { DefinedIntegrationsPort } from '@integrations/application/ports/defined-integrations.port';
import type { HookCallsPort } from '@integrations/application/ports/hook-calls.port';
import type {
  HookRequest,
  HookRequestsPort,
  RequestOnItsWay,
} from '@integrations/application/ports/hook-requests.port';
import type {
  HookEventInstance,
  HookRuntimePort,
  ListeningHook,
  StepRequest,
  StepResult,
  WrittenStep,
} from '@integrations/application/ports/hook-runtime.port';
import {
  type CallAttempt,
  type IntegrationRuntimePort,
  isToolOutput,
} from '@integrations/application/ports/integration-runtime.port';
import type {
  MeteredCallsPort,
  MeterOutcome,
} from '@integrations/application/ports/metered-calls.port';
import type { TaskView } from '@integrations/application/ports/tasks-for-hooks.port';
import type { CallAuthResolver } from '@integrations/application/services/call-auth-resolver.service';
import type { HookCallbackTokens } from '@integrations/application/services/hook-callback-tokens.service';
import { hookStepTool } from '@integrations/application/services/hook-step-tools';
import { replayDenialOf } from '@integrations/application/services/replay-denials';
import type { UnmeteredCalls } from '@integrations/application/services/unmetered-calls.service';
import { InvalidToolInputsError } from '@integrations/domain/exceptions/invalid-tool-inputs.error';
import {
  HookFailure,
  mayHaveTakenEffect,
} from '@integrations/domain/value-objects/hook-failure.vo';
import type { HookStepName } from '@integrations/domain/value-objects/hook-step-name.vo';
import {
  type WaitingHookStep,
  waitExpiredAt,
} from '@integrations/domain/value-objects/hook-step-outcome.vo';
import type { Hook } from '@integrations/domain/value-objects/hook.vo';
import type { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import type { MeteredUsage } from '@integrations/domain/value-objects/metered-usage.vo';
import { ToolInputs } from '@integrations/domain/value-objects/tool-inputs.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { EffectsPort } from '@shared-kernel/application/ports/effects.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import {
  performOnce,
  type Settling,
} from '@shared-kernel/application/services/perform-once';

type CallStep = Extract<WrittenStep, { kind: 'call' }>;

type RequestStep = Extract<WrittenStep, { kind: 'request' }>;

type UnwritableStep = Extract<WrittenStep, { kind: 'unwritable' }>;

type Called =
  | { readonly inputs: ToolCallInputs; readonly failure: HookFailure }
  | {
      readonly inputs: ToolCallInputs;
      readonly attempt: CallAttempt;
      readonly integration: IntegrationKey;
    };

const failedAt = (name: HookStepName, failure: HookFailure): StepResult => ({
  outcome: {
    name,
    status: 'failed',
    code: failure.code,
    reason: failure.reason,
    output: null,
  },
  denyReason: null,
  trace: null,
});

const failureOf = (attempt: CallAttempt, hook: Hook): HookFailure | null => {
  if (attempt.kind === 'answered') {
    return null;
  }

  return attempt.kind === 'timed-out'
    ? HookFailure.tookLongerThan(hook.timeoutSeconds)
    : HookFailure.callFailed(attempt.fact);
};

const settlingOf = (attempt: CallAttempt): Settling => {
  switch (attempt.kind) {
    case 'answered':
      return { kind: 'settles', stored: attempt.output };
    case 'timed-out':
      return { kind: 'stays-started' };
    case 'failed':
      return mayHaveTakenEffect(attempt.fact)
        ? { kind: 'stays-started' }
        : { kind: 'releases' };
  }
};

const AFTER_USAGE_NOTE =
  'Its model cost is not in the run’s spend. The run’s usage was recorded before this step.';

export class HookSteps {
  constructor(
    private readonly runtime: HookRuntimePort,
    private readonly requests: HookRequestsPort,
    private readonly defined: DefinedIntegrationsPort,
    private readonly integrations: IntegrationRuntimePort,
    private readonly callAuth: CallAuthResolver,
    private readonly callbacks: HookCallbackTokens,
    private readonly calls: HookCallsPort,
    private readonly meters: MeteredCallsPort,
    private readonly unmetered: UnmeteredCalls,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
    private readonly effects: EffectsPort,
  ) {}

  async take(request: StepRequest): Promise<StepResult> {
    const hook = request.hook.written;

    if (!hook) {
      return failedAt(request.step, HookFailure.ofBrokenHook());
    }

    const now = this.clock.now();
    const unstartable = hook.startFailure(request.step, {
      deadline: request.deadline,
      now,
      resuming: request.resuming !== null,
    });

    if (unstartable) {
      return failedAt(request.step, unstartable);
    }

    if (request.resuming) {
      return this.resumed(request, request.resuming, now);
    }

    const step = this.runtime.written(
      request.hook,
      request.step,
      request.instance,
      request.earlier,
    );

    if (step.kind === 'unwritable') {
      return this.unwritten(hook, step, request, now);
    }

    return step.kind === 'call'
      ? this.called(hook, step, request, now)
      : this.requested(hook, step, request, now);
  }

  async replayDenial(
    hook: ListeningHook,
    task: TaskView,
  ): Promise<string | null> {
    if (!hook.written) {
      return null;
    }

    return replayDenialOf(
      this.integrations,
      await this.defined.ofTeam(task.teamId),
      hook.written,
      task.teamId,
    );
  }

  async traced(
    instance: HookEventInstance,
    stepResult: StepResult,
  ): Promise<void> {
    const { run } = instance;

    if (!stepResult.trace || !run) {
      return;
    }

    try {
      await this.calls.record(run, stepResult.trace);
    } catch (error) {
      this.logger.warn(
        { err: error, run: run.runId.value, attempt: run.attempt },
        'Could not trace a hook call',
      );
    }
  }

  private unwritten(
    hook: Hook,
    { name, failure }: UnwritableStep,
    request: StepRequest,
    now: Date,
  ): StepResult {
    const goes = hook.targetOf(name);

    return {
      ...failedAt(name, failure),
      trace: goes && {
        hook: request.hook.key.value,
        step: name.value,
        kind: goes.kind,
        target: goes.target ?? 'unknown address',
        request: null,
        response: failure.reason,
        status: null,
        failed: true,
        startedAt: now,
        ms: 0,
        note: null,
      },
    };
  }

  private async requested(
    hook: Hook,
    step: RequestStep,
    request: StepRequest,
    now: Date,
  ): Promise<StepResult> {
    const sending: HookRequest = {
      hook: request.hook,
      instance: request.instance,
      step: step.name,
      url: step.url.toString(),
      headers: step.headers,
      body: step.body,
      fromNetwork: step.fromNetwork,
      placement: step.placement,
      signing: step.signing,
      deadline: request.deadline,
      waitMode: request.waitMode,
    };
    const denial = hook.requestDenial(step.name, step.url);

    if (denial) {
      return this.requests.notSent(sending, denial, now);
    }

    const { instance } = request;
    const callback = await this.callbacks.issued({
      workspaceId: instance.task.workspaceId,
      taskId: instance.task.taskId,
      hook: request.hook.key,
      firing: instance.firing,
    });

    return this.requests.sent(sending, callback, now);
  }

  // Its answer is found by its call, so it does not matter whether the hook can still write what was sent. A step that was put before it, and whose output its text now names, has not run yet.
  private async resumed(
    request: StepRequest,
    waiting: WaitingHookStep,
    now: Date,
  ): Promise<StepResult> {
    const step = this.runtime.written(
      request.hook,
      request.step,
      request.instance,
      request.earlier,
    );
    const text = step.kind === 'request' ? step : null;
    const sent: RequestOnItsWay = {
      hook: request.hook,
      step: request.step,
      url: text?.url.toString() ?? null,
      body: text?.body ?? null,
      placement: text?.placement ?? null,
    };
    const answered = await this.requests.resumed(sent, waiting, now);

    if (answered) {
      return answered;
    }

    return waitExpiredAt(waiting, now)
      ? this.requests.unanswered(sent, now)
      : { outcome: waiting, denyReason: null, trace: null };
  }

  private async called(
    hook: Hook,
    step: CallStep,
    request: StepRequest,
    started: Date,
  ): Promise<StepResult> {
    const called = await this.calling(hook, step, request);
    const failure =
      'failure' in called ? called.failure : failureOf(called.attempt, hook);
    const output =
      'attempt' in called && called.attempt.kind === 'answered'
        ? called.attempt.output
        : null;
    const ended = this.clock.now();
    const metered =
      'attempt' in called
        ? await this.metered(request, step, called, ended)
        : null;

    return {
      outcome:
        failure === null
          ? { name: step.name, status: 'done', output }
          : {
              name: step.name,
              status: 'failed',
              code: failure.code,
              reason: failure.reason,
              output: null,
            },
      denyReason: null,
      trace: {
        hook: request.hook.key.value,
        step: step.name.value,
        kind: 'call',
        target: step.tool.value,
        request: called.inputs,
        response: failure?.reason ?? output,
        status: null,
        failed: failure !== null,
        startedAt: started,
        ms: Math.max(ended.getTime() - started.getTime(), 0),
        note: metered === 'after-usage' ? AFTER_USAGE_NOTE : null,
      },
    };
  }

  private async metered(
    request: StepRequest,
    step: CallStep,
    called: Extract<Called, { attempt: CallAttempt }>,
    at: Date,
  ): Promise<MeterOutcome | null> {
    const { run } = request.instance;
    const ids = {
      run: run?.runId.value ?? null,
      attempt: run?.attempt ?? null,
      hook: request.hook.key.value,
      tool: step.tool.value,
    };

    const meter = async (
      usage: MeteredUsage,
      when: Date,
    ): Promise<MeterOutcome | null> => {
      const outcome = run
        ? await this.meters
            .record(run, {
              tool: step.tool,
              integration: called.integration,
              hook: request.hook.key,
              usage,
              at: when,
            })
            .catch((error: unknown) => {
              this.logger.warn(
                { err: error, ...ids },
                'Could not record what a hook call used',
              );

              return null;
            })
        : 'no-run';

      if (outcome === 'no-run' || outcome === 'after-usage') {
        this.unmetered.noticed(
          {
            integration: called.integration,
            tool: step.tool,
            hook: request.hook.key,
            usage,
            because: outcome,
          },
          ids,
        );
      }

      return outcome;
    };

    if (called.attempt.kind !== 'timed-out') {
      return called.attempt.usage ? meter(called.attempt.usage, at) : null;
    }

    this.logger.warn(
      ids,
      'A hook call timed out, so what its model used is recorded only if its answer arrives',
    );

    void called.attempt.late.then(async (usage) => {
      if (usage) {
        await meter(usage, this.clock.now());
      }
    });

    return null;
  }

  private async calling(
    hook: Hook,
    step: CallStep,
    request: StepRequest,
  ): Promise<Called> {
    const { task } = request.instance;
    const resolved = await hookStepTool(
      this.integrations,
      await this.defined.ofTeam(task.teamId),
      step.tool,
      task,
    );
    const denial = hook.callDenial(
      step.tool,
      resolved?.provided ?? null,
      resolved?.integration.actsAs ?? null,
    );

    if (denial || !resolved) {
      return {
        inputs: {},
        failure:
          denial ??
          HookFailure.refusedByPolicy(
            `names ${step.tool.value}, which no integration offers`,
          ),
      };
    }

    let inputs: ToolInputs;

    try {
      inputs = ToolInputs.of(resolved.provided, step.with, (name) =>
        resolved.defaultFor(name),
      );
    } catch (error) {
      if (!(error instanceof InvalidToolInputsError)) {
        throw error;
      }

      return { inputs: {}, failure: HookFailure.unwritable(error.because) };
    }

    const callAuth = await this.callAuth.of(task.teamId, resolved.integration);
    const attempting = () =>
      resolved.attempt(
        inputs.values,
        callAuth,
        request.deadline.getTime() - this.clock.now().getTime(),
      );
    const firing = request.instance.firing;

    if (!firing || resolved.provided.readOnly) {
      return {
        inputs: inputs.values,
        integration: resolved.integration.key,
        attempt: await attempting(),
      };
    }

    const performed = await performOnce(
      this.effects,
      {
        scope: `hook-firing:${firing.value}`,
        key: `step:${step.name.value}`,
        request: inputs.values,
      },
      attempting,
      settlingOf,
    );

    switch (performed.kind) {
      case 'performed':
        return {
          inputs: inputs.values,
          integration: resolved.integration.key,
          attempt: performed.result,
        };
      case 'replayed':
        return {
          inputs: inputs.values,
          integration: resolved.integration.key,
          attempt: {
            kind: 'answered',
            output: isToolOutput(performed.stored) ? performed.stored : null,
            usage: null,
          },
        };
      case 'may-have-taken-effect':
        return {
          inputs: inputs.values,
          failure: HookFailure.notCalledAgain(),
        };
    }
  }
}
