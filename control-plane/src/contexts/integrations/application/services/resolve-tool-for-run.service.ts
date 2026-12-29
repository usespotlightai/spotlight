import { RecordToolOutputCommand } from '@integrations/application/commands/record-tool-output.command';
import type {
  DeclaredTool,
  ToolCallInputs,
} from '@integrations/application/dto/declared-tool.dto';
import type { DefinedIntegrationsPort } from '@integrations/application/ports/defined-integrations.port';
import type { InboxLinksPort } from '@integrations/application/ports/inbox-links.port';
import type {
  IntegrationRuntimePort,
  ResolvedTool,
  ToolAnswer,
} from '@integrations/application/ports/integration-runtime.port';
import type { MeteredCallsPort } from '@integrations/application/ports/metered-calls.port';
import type { UnlinkedTaskView } from '@integrations/application/ports/tasks-for-hooks.port';
import type { CallAuthResolver } from '@integrations/application/services/call-auth-resolver.service';
import type {
  PersonToolRuleRecord,
  PersonToolRules,
} from '@integrations/application/services/person-tool-rules.service';
import type { UnmeteredCalls } from '@integrations/application/services/unmetered-calls.service';
import {
  type ActingAs,
  ConnectionChoice,
} from '@integrations/domain/services/connection-choice';
import type { ConnectionMissing } from '@integrations/domain/value-objects/connection-missing.vo';
import type { CallFailureFact } from '@integrations/domain/value-objects/hook-failure.vo';
import type { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import type { MeteredUsage } from '@integrations/domain/value-objects/metered-usage.vo';
import type { RunAttemptRef } from '@integrations/domain/value-objects/run-attempt-ref.vo';
import type { ToolName } from '@integrations/domain/value-objects/tool-name.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface RunTool {
  readonly declared: DeclaredTool;
  readonly actingAs: ActingAs | null;
  readonly missing: ConnectionMissing | null;
  readonly personRule: PersonToolRuleRecord | null;
  defaultFor(input: string): unknown;
  effectKey(inputs: ToolCallInputs): string | null;
  call(inputs: ToolCallInputs): Promise<RunToolCall>;
}

interface RunTeam {
  readonly teamId: TeamId;
  readonly workspaceId: WorkspaceId;
}

export type RunToolCall =
  | ({ readonly kind: 'answered' } & ToolAnswer)
  | { readonly kind: 'failed'; readonly fact: CallFailureFact };

export class ResolveToolForRun {
  constructor(
    private readonly defined: DefinedIntegrationsPort,
    private readonly runtime: IntegrationRuntimePort,
    private readonly callAuthResolver: CallAuthResolver,
    private readonly personRules: PersonToolRules,
    private readonly links: InboxLinksPort,
    private readonly recording: CommandHandlerPort<
      RecordToolOutputCommand,
      void
    >,
    private readonly meters: MeteredCallsPort,
    private readonly unmetered: UnmeteredCalls,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
  ) {}

  async resolve(
    tool: ToolName,
    task: UnlinkedTaskView,
    run: RunAttemptRef,
    requester: UserId | null,
  ): Promise<RunTool | null> {
    const resolved = await this.runtime.tool(
      await this.defined.ofTeam(task.teamId),
      tool,
      {
        ...task,
        runId: run.runId,
        url: await this.links.task(task.workspaceId, task.teamId, task.taskId),
      },
    );

    return resolved ? this.usable(resolved, tool, task, run, requester) : null;
  }

  // For the run of a named agent in a chat.
  async resolveWithoutTask(
    tool: ToolName,
    team: RunTeam,
    run: RunAttemptRef,
    requester: UserId | null,
  ): Promise<RunTool | null> {
    const resolved = await this.runtime.toolWithoutTask(
      await this.defined.ofTeam(team.teamId),
      tool,
      team.teamId,
    );

    return resolved ? this.usable(resolved, tool, team, run, requester) : null;
  }

  private async usable(
    resolved: ResolvedTool,
    tool: ToolName,
    { teamId, workspaceId }: RunTeam,
    run: RunAttemptRef,
    requester: UserId | null,
  ): Promise<RunTool> {
    const found = await this.callAuthResolver.connectionFor(
      teamId,
      resolved.integration,
      requester,
      resolved.tokenGoesTo,
    );

    if (found.kind === 'missing') {
      return {
        declared: resolved.declared,
        actingAs: null,
        personRule: null,
        missing: found.missing,
        defaultFor: (input) => resolved.defaultFor(input),
        effectKey: (inputs) => resolved.effectKey(inputs),
        call: async () => {
          throw new InconsistentStateError(
            'integration tool',
            `${tool.value} was called without the connection it acts with`,
          );
        },
      };
    }

    return {
      declared: resolved.declared,
      personRule: await this.personRules.ruleFor(
        teamId,
        resolved.integration.key,
        found.owner,
        tool,
      ),
      actingAs: ConnectionChoice.actingAs(
        resolved.integration,
        found.owner,
        found.connection,
      ),
      missing: null,
      defaultFor: (input) => resolved.defaultFor(input),
      effectKey: (inputs) => resolved.effectKey(inputs),
      call: async (inputs) => {
        const answer = await resolved.attempt(
          inputs,
          await this.callAuthResolver.forRun(
            {
              teamId,
              workspaceId,
              run,
              injectedSecrets: resolved.injectedSecrets,
            },
            resolved.integration,
            found.connection,
          ),
          null,
        );

        if (answer.kind === 'timed-out') {
          throw new InconsistentStateError(
            'integration tool',
            `${tool.value} timed out on a call without a deadline`,
          );
        }

        if (answer.usage) {
          await this.metered(run, tool, resolved.integration.key, answer.usage);
        }

        if (answer.kind === 'failed') {
          return answer;
        }

        this.recording
          .execute(new RecordToolOutputCommand(teamId, tool, answer.output))
          .catch((error: unknown) =>
            this.logger.debug(
              { tool: tool.value, err: error },
              'Could not record what a tool answered',
            ),
          );

        return answer;
      },
    };
  }

  private async metered(
    run: RunAttemptRef,
    tool: ToolName,
    integration: IntegrationKey,
    usage: MeteredUsage,
  ): Promise<void> {
    const outcome = await this.meters
      .record(run, {
        tool,
        integration,
        hook: null,
        usage,
        at: this.clock.now(),
      })
      .catch((error: unknown) => {
        this.logger.warn(
          { tool: tool.value, run: run.runId.value, err: error },
          'Could not record what a tool used',
        );

        return null;
      });

    if (outcome === 'no-run' || outcome === 'after-usage') {
      this.unmetered.noticed(
        { integration, tool, hook: null, usage, because: outcome },
        { run: run.runId.value, attempt: run.attempt },
      );
    }
  }
}
