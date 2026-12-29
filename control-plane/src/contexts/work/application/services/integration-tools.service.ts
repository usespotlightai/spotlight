import type { LeasedAttempt } from '@runs/application/ports/run-leases.port';
import type { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { PersonRuleMapper } from '@work/application/mappers/person-rule.mapper';
import { ToolActingAsMapper } from '@work/application/mappers/tool-acting-as.mapper';
import { ToolDeclarationMapper } from '@work/application/mappers/tool-declaration.mapper';
import type {
  IntegrationTool,
  IntegrationToolCallsPort,
  RunAttemptDto,
} from '@work/application/ports/integration-tool-calls.port';
import type {
  ChatToolContext,
  ResolvedTool,
  TaskToolContext,
  ToolContext,
} from '@work/application/ports/integration-tools.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import { actsAsItsApprover } from '@work/application/rendering/acts-as-its-approver';
import type { IntegrationTaskViews } from '@work/application/services/integration-task-views.service';
import type { NamedAgents } from '@work/application/services/named-agents.service';
import type { RunWorks } from '@work/application/services/run-works.service';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';

export interface IntegrationToolResolver {
  resolve(
    tool: Tool,
    context: ToolContext,
    attempt: LeasedAttempt,
    runnerId: string,
  ): Promise<ResolvedTool | null>;
}

export class IntegrationTools implements IntegrationToolResolver {
  constructor(
    private readonly tasks: TaskRepository,
    private readonly lines: LineMapsPort,
    private readonly taskViews: IntegrationTaskViews,
    private readonly calls: IntegrationToolCallsPort,
    private readonly works: RunWorks,
    private readonly chats: Pick<ChatRepository, 'find'>,
    private readonly agents: Pick<NamedAgents, 'mayUse'>,
  ) {}

  async resolve(
    tool: Tool,
    context: ToolContext,
    attempt: LeasedAttempt,
    runnerId: string,
  ): Promise<ResolvedTool | null> {
    const at = { runId: attempt.runId.value, attempt: attempt.attempt };
    const found =
      context.kind === 'task'
        ? await this.onTask(tool, context, at)
        : await this.inChat(tool, context, at);

    if (!found) {
      return null;
    }

    // A run that acts for nobody makes the call as the person who approves it.
    const needsApprover =
      context.kind === 'chat' &&
      !context.requester &&
      (found.missing?.because === 'no-requester' ||
        found.actingAs?.actsAs === 'requester');
    const declared = ToolDeclarationMapper.toDeclared(found.declared);

    return {
      declared: needsApprover
        ? declared.withApproval(actsAsItsApprover(tool))
        : declared,
      actingAs: found.actingAs
        ? ToolActingAsMapper.toActingAs(found.actingAs)
        : null,
      missing: needsApprover && !context.approver ? null : found.missing,
      personRule: found.personRule
        ? PersonRuleMapper.toRule(found.personRule)
        : null,
      defaultFor: (input) => found.defaultFor(input.name),
      effectKey: (inputs) => found.effectKey(inputs.values),
      call: async (inputs) => {
        await this.works.stillOn(attempt, runnerId);
        return found.call(inputs.values);
      },
    };
  }

  private async onTask(
    tool: Tool,
    context: TaskToolContext,
    at: RunAttemptDto,
  ): Promise<IntegrationTool | null> {
    const [task, line] = await Promise.all([
      this.tasks.find(context.taskId),
      this.lines.findByStation(context.stationId),
    ]);
    const view = task && line ? await this.taskViews.of(task, line) : null;

    return view
      ? this.calls.resolve(
          tool.value,
          view,
          at,
          context.requester?.value ?? null,
        )
      : null;
  }

  // Its team can take a tool from an agent while it runs.
  private async inChat(
    tool: Tool,
    context: ChatToolContext,
    at: RunAttemptDto,
  ): Promise<IntegrationTool | null> {
    const chat = await this.chats.find(context.chatId);

    return chat && (await this.agents.mayUse(chat, tool))
      ? this.calls.resolveWithoutTask(
          tool.value,
          {
            teamId: context.teamId.value,
            workspaceId: context.workspaceId.value,
          },
          at,
          (context.requester ?? context.approver)?.value ?? null,
        )
      : null;
  }
}
