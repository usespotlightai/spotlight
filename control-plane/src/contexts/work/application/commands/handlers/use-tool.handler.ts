import type { LeasedRunFacts } from '@runs/application/ports/run-leases.port';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type {
  Effect,
  EffectRecord,
  EffectsPort,
} from '@shared-kernel/application/ports/effects.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import {
  isSameEffect,
  performOnceAs,
  type Settling,
} from '@shared-kernel/application/services/perform-once';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import type { UseToolCommand } from '@work/application/commands/use-tool.command';
import type { ToolAnswerDto } from '@work/application/dto/tool-answer.dto';
import { ToolAlreadyUsedError } from '@work/application/errors/tool-already-used.error';
import { ToolMayHaveTakenEffectError } from '@work/application/errors/tool-may-have-taken-effect.error';
import { ToolActingAsMapper } from '@work/application/mappers/tool-acting-as.mapper';
import type { ToolCallResultDto } from '@work/application/ports/integration-tool-calls.port';
import type { ResolvedTool } from '@work/application/ports/integration-tools.port';
import type {
  HookDecision,
  LifecycleHooksPort,
} from '@work/application/ports/lifecycle-hooks.port';
import type {
  TaskViewDto,
  TaskViewsPort,
} from '@work/application/ports/task-views.port';
import type { ToolUsesPort } from '@work/application/ports/tool-uses.port';
import { RunEffectScopes } from '@work/application/services/run-effect-scopes';
import type { RunWorks } from '@work/application/services/run-works.service';
import { ToolCallFailures } from '@work/application/services/tool-call-failures';
import type { ToolSources } from '@work/application/services/tool-sources.service';
import { WorkRequesters } from '@work/application/services/work-requesters';
import { RecordedToolUse } from '@work/domain/entities/recorded-tool-use.entity';
import { LeaseLostError } from '@work/domain/exceptions/lease-lost.error';
import { ToolApprovalDismissedError } from '@work/domain/exceptions/tool-approval-dismissed.error';
import { ToolAwaitsApprovalError } from '@work/domain/exceptions/tool-awaits-approval.error';
import { ToolAwaitsConnectionError } from '@work/domain/exceptions/tool-awaits-connection.error';
import { ToolBlockedByPersonError } from '@work/domain/exceptions/tool-blocked-by-person.error';
import { ToolConnectionDeniedError } from '@work/domain/exceptions/tool-connection-denied.error';
import { ToolHookDeniedError } from '@work/domain/exceptions/tool-hook-denied.error';
import { ToolNeedsWorkError } from '@work/domain/exceptions/tool-needs-work.error';
import { UnknownToolError } from '@work/domain/exceptions/unknown-tool.error';
import { StricterRule } from '@work/domain/services/stricter-rule';
import { ToolEnablement } from '@work/domain/services/tool-enablement';
import { UnknownOutcomes } from '@work/domain/services/unknown-outcomes';
import type { ToolActingAs } from '@work/domain/value-objects/tool-acting-as.vo';
import type { ToolInputs } from '@work/domain/value-objects/tool-inputs.vo';
import { ToolOutput } from '@work/domain/value-objects/tool-output.vo';

interface Using {
  readonly run: LeasedRunFacts;
  readonly runnerId: string;
  readonly tool: Tool;
  readonly resolved: ResolvedTool;
}

const settlingOf = (result: ToolCallResultDto): Settling => {
  if (result.outcome === 'answered') {
    return { kind: 'settles', stored: result.output };
  }

  return result.failure.mayHaveTakenEffect
    ? { kind: 'stays-started' }
    : { kind: 'releases' };
};

export class UseToolHandler implements CommandHandlerPort<
  UseToolCommand,
  ToolAnswerDto
> {
  constructor(
    private readonly works: RunWorks,
    private readonly sources: ToolSources,
    private readonly taskViews: TaskViewsPort,
    private readonly hooks: LifecycleHooksPort,
    private readonly ids: IdGeneratorPort,
    private readonly uses: ToolUsesPort,
    private readonly clock: ClockPort,
    private readonly effects: EffectsPort,
  ) {}

  async execute(command: UseToolCommand): Promise<ToolAnswerDto> {
    try {
      const tool = Tool.of(command.tool);
      const { run, work } = await this.works.leasedBy(
        command.runId,
        command.runnerId,
      );

      ToolEnablement.assertEnabled(tool, {
        actsBeyondItself: run.policy.actsBeyondItself,
        manifest: run.manifest,
      });

      if (!work) {
        throw new ToolNeedsWorkError(tool.value);
      }

      const context = await work.toolContext(tool);
      const resolved = await this.sources.resolve(
        tool,
        run,
        context,
        command.runnerId,
      );

      if (!resolved) {
        throw new UnknownToolError(tool.value);
      }

      ToolEnablement.assertCallable(resolved.declared, {
        actsBeyondItself: run.policy.actsBeyondItself,
        manifest: run.manifest,
      });

      if (resolved.missing) {
        const asked = await work.askToConnect(
          resolved.declared,
          resolved.missing,
        );

        if (asked.kind === 'asked') {
          throw new ToolAwaitsConnectionError(
            tool.value,
            resolved.missing.integrationName,
          );
        }

        throw new ToolConnectionDeniedError(tool.value, asked.reason);
      }

      const ruled = StricterRule.of(resolved.declared, resolved.personRule);

      if (ruled.kind === 'blocked') {
        throw new ToolBlockedByPersonError(tool.value, ruled.by);
      }

      const declared =
        ruled.kind === 'needs-approval'
          ? resolved.declared.withApproval(ruled.needed)
          : resolved.declared;
      const { intent, rest } = declared.intentIn(command.input);
      const accepted = declared.accept(rest, (input) =>
        resolved.defaultFor(input),
      );
      const using = { run, runnerId: command.runnerId, tool, resolved };
      const effectOf = (each: ToolInputs): Effect | null =>
        declared.readOnly
          ? null
          : {
              scope: RunEffectScopes.ofTool(run.runId, tool),
              key: resolved.effectKey(each),
              request: each.values,
            };
      const asked = effectOf(accepted);
      const earlier = await this.earlierOf(using, asked, accepted);

      if (earlier.state !== 'none') {
        return this.answeredBefore(tool, earlier, resolved.actingAs);
      }

      const cleared = await work.clearFor(
        declared,
        declared.callWith(accepted),
        intent,
      );

      if (cleared.kind === 'pending') {
        throw new ToolAwaitsApprovalError(tool.value);
      }

      if (cleared.kind === 'dismissed') {
        throw new ToolApprovalDismissedError(tool.value, cleared.reason);
      }

      let inputs = accepted;
      let sent = asked;
      let sentEarlier: EffectRecord = { state: 'none' };

      try {
        if (cleared.edited) {
          inputs = declared.accept(cleared.edited.values, (input) =>
            resolved.defaultFor(input),
          );
          sent = effectOf(inputs);

          // The run may have made the changed call itself before.
          if (asked && sent && !isSameEffect(asked, sent)) {
            sentEarlier = await this.earlierOf(using, sent, inputs);
          }
        }
      } catch (error) {
        await cleared.returned();
        throw error;
      }

      if (sentEarlier.state !== 'none') {
        await cleared.returned();

        return this.answeredBefore(tool, sentEarlier, resolved.actingAs);
      }

      try {
        const taskView = await this.taskViewOf(run);
        const decision: HookDecision = taskView
          ? await this.hooks.before(taskView, {
              on: 'tool.using',
              tool: tool.value,
              inputs: inputs.values,
            })
          : { kind: 'allowed' };

        if (decision.kind === 'denied') {
          throw new ToolHookDeniedError(tool.value, decision.reason);
        }

        await this.works.stillOn(run, command.runnerId);
      } catch (error) {
        await cleared.returned();
        throw error;
      }

      let result: ToolCallResultDto;

      try {
        const performed =
          asked && sent
            ? await performOnceAs(
                this.effects,
                { asked, sent },
                () => resolved.call(inputs),
                settlingOf,
              )
            : ({
                kind: 'performed',
                result: await resolved.call(inputs),
              } as const);

        if (performed.kind !== 'performed') {
          await cleared.returned();

          return this.answeredBefore(
            tool,
            performed.kind === 'replayed'
              ? {
                  state: 'settled',
                  result: performed.stored,
                  sameRequest: performed.sameRequest,
                }
              : { state: 'started' },
            resolved.actingAs,
          );
        }

        result = performed.result;
      } catch (error) {
        await cleared.returned();

        if (error instanceof LeaseLostError) {
          throw error;
        }

        await this.used(
          run,
          tool,
          inputs,
          ToolOutput.answered(error instanceof Error ? error.message : null),
          true,
          resolved.actingAs,
        );
        throw error;
      }

      if (result.outcome === 'failed') {
        await cleared.returned();
        await this.used(
          run,
          tool,
          inputs,
          ToolOutput.answered(result.failure.reason),
          true,
          resolved.actingAs,
        );
        throw ToolCallFailures.errorOf(result.failure);
      }

      const { output } = result;

      await this.used(
        run,
        tool,
        inputs,
        ToolOutput.answered(output),
        false,
        resolved.actingAs,
      );

      return {
        output,
        actingAs: resolved.actingAs
          ? ToolActingAsMapper.toDto(resolved.actingAs)
          : null,
      };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  private async earlierOf(
    using: Using,
    effect: Effect | null,
    inputs: ToolInputs,
  ): Promise<EffectRecord> {
    if (!effect) {
      return { state: 'none' };
    }

    const found = await this.effects.find(effect);

    return found.state === 'started'
      ? this.reconciled(using, { effect, startedAt: found.startedAt }, inputs)
      : found;
  }

  // The tool looks up what the earlier call did, once that call has ended: what took effect is the answer, and what took none may be called again.
  private async reconciled(
    using: Using,
    claim: { readonly effect: Effect; readonly startedAt: Date },
    inputs: ToolInputs,
  ): Promise<EffectRecord> {
    const { run, tool, resolved } = using;
    const started = { state: 'started', startedAt: claim.startedAt } as const;

    if (!resolved.reconcile) {
      return started;
    }

    if (!UnknownOutcomes.reconcilable(claim.startedAt, this.clock.now())) {
      throw new ToolMayHaveTakenEffectError(
        tool.value,
        UnknownOutcomes.reconcilableAt(claim.startedAt),
      );
    }

    // The lookup can write to the task and the ledger, so the run must still hold its runner, as for the call.
    await this.works.stillOn(run, using.runnerId);

    const reconciliation = await resolved.reconcile(inputs, claim.startedAt);

    if (reconciliation.kind === 'no-effect') {
      // Another call may have looked it up too, and be under way since.
      await this.effects.release(claim.effect, claim.startedAt);

      return { state: 'none' };
    }

    if (reconciliation.kind === 'unknown') {
      return started;
    }

    await this.effects.settle(claim.effect, reconciliation.output);
    await this.used(
      run,
      tool,
      inputs,
      ToolOutput.answered(reconciliation.output),
      false,
      resolved.actingAs,
    );

    return {
      state: 'settled',
      result: reconciliation.output,
      sameRequest: true,
    };
  }

  private answeredBefore(
    tool: Tool,
    earlier:
      | { readonly state: 'started' }
      | Extract<EffectRecord, { state: 'settled' }>,
    actingAs: ToolActingAs | null,
  ): ToolAnswerDto {
    if (earlier.state === 'started') {
      throw new ToolMayHaveTakenEffectError(tool.value);
    }

    if (!earlier.sameRequest) {
      throw new ToolAlreadyUsedError(tool.value, earlier.result);
    }

    return {
      output: earlier.result,
      actingAs: actingAs ? ToolActingAsMapper.toDto(actingAs) : null,
    };
  }

  private taskViewOf(run: LeasedRunFacts): Promise<TaskViewDto | null> {
    const task = WorkRequesters.taskOf(run.requester);

    return task
      ? this.taskViews.of(task.value, run.runId.value)
      : Promise.resolve(null);
  }

  private async used(
    run: LeasedRunFacts,
    tool: Tool,
    inputs: ToolInputs,
    output: ToolOutput,
    failed: boolean,
    actingAs: ToolActingAs | null,
  ): Promise<void> {
    const use = RecordedToolUse.of({
      run: {
        id: run.runId,
        attempt: run.attempt,
        task: WorkRequesters.taskOf(run.requester),
      },
      useId: this.ids.generate(),
      tool,
      inputs,
      output,
      failed,
      actingAs,
      at: this.clock.now(),
    });

    if (use) {
      await this.uses.record(use);
    }
  }
}
