import type { RepositorySettingsPort } from '@github/application/ports/repository-settings.port';
import type { LeasedRunFacts } from '@runs/application/ports/run-leases.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { ConnectionMissingDto } from '@work/application/ports/integration-tool-calls.port';
import type { ChatToolContext } from '@work/application/ports/integration-tools.port';
import { ApprovalAsked } from '@work/application/rendering/approval-asked';
import { ChatRefused } from '@work/application/rendering/chat-refused';
import type { MainChatStandIns } from '@work/application/services/main-chat-stand-ins.service';
import { rereadingChatOnConflict } from '@work/application/services/rereading-chat-on-conflict';
import type { RunTraces } from '@work/application/services/run-traces.service';
import type {
  ArtifactSource,
  Cleared,
  ConnectionAsked,
  PermissionCleared,
  RunWork,
} from '@work/application/services/run-work';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { ChatPush } from '@work/domain/services/chat-push';
import type { ApprovalIntent } from '@work/domain/value-objects/approval-intent.vo';
import { ApprovalSubject } from '@work/domain/value-objects/approval-subject.vo';
import type { Attachment } from '@work/domain/value-objects/attachment.vo';
import { Branch } from '@work/domain/value-objects/branch.vo';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import type { DeclaredTool } from '@work/domain/value-objects/declared-tool.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import type { RefUpdate } from '@work/domain/value-objects/ref-update.vo';
import type { ToolCall } from '@work/domain/value-objects/tool-call.vo';

export class ChatRunWork implements RunWork {
  constructor(
    private readonly run: LeasedRunFacts,
    private readonly chat: Chat,
    private readonly chats: ChatRepository,
    private readonly tasks: TaskRepository,
    private readonly settings: RepositorySettingsPort,
    private readonly clock: ClockPort,
    private readonly traces: Pick<RunTraces, 'mark'>,
    private readonly standIns: MainChatStandIns,
  ) {}

  get workspaceId(): WorkspaceId {
    return this.chat.workspaceId;
  }

  get artifactSource(): ArtifactSource {
    return {
      chatId: this.chat.id,
      limit: this.chat.limit,
    };
  }

  async acknowledgeUpTo(position: number, at: Date): Promise<void> {
    const acknowledged = this.chat.acknowledgeUpTo(
      this.run.runId,
      MessagePosition.of(position),
      at,
    );

    if (acknowledged !== this.chat) {
      await this.chats.save(acknowledged);
    }
  }

  attachment(attachmentId: string): Attachment | null {
    return (
      this.chat.sharedAttachments.find(
        (each) => each.id.value === attachmentId,
      ) ?? null
    );
  }

  async repositoryNamed(name: string): Promise<Repository | null> {
    return this.chat.repositoryNamed(name);
  }

  readonly limitsPushes = true;

  async pushRefusal(
    repository: Repository,
    updates: readonly RefUpdate[],
  ): Promise<string | null> {
    if (updates.length === 0) {
      return null;
    }

    const named = await this.settings
      .defaultBranchNameOf(this.chat.workspaceId, repository)
      .catch(() => null);

    if (!nonEmpty(named)) {
      return `Spotlight could not read the default branch of ${repository.value} from GitHub, so it cannot check this push. Push again in a minute.`;
    }

    const defaultBranch = Branch.of(named);
    const holder = await this.standIns.holderOf(this.chat);

    for (const update of updates) {
      const branch = update.branch;
      const refusal = ChatPush.refusal({
        chat: holder,
        update,
        defaultBranch,
        owner: branch
          ? await this.tasks.onBranch(this.chat.workspaceId, branch)
          : null,
        repository,
        followsTextFromOutside: this.chat.followsTextFromOutside,
        onlyLooksBack: this.chat.onlyLooksBack,
        onlyAnswers: this.chat.limit === 'only-answers',
        replacedFrom: await this.standIns.replacedFrom(
          this.chat,
          repository,
          update,
        ),
      });

      if (refusal) {
        return ChatRefused.text(refusal);
      }
    }

    const taken = await this.standIns.takenBranch(
      this.chat,
      this.run.runId,
      repository,
      updates,
    );

    return (
      taken &&
      ChatRefused.text({
        kind: 'branch-of-another-run',
        branch: taken,
        mayPlan: this.chat.limit === null,
      })
    );
  }

  pushing(): Promise<void> {
    return this.traces.mark(this.run.runId, 'push');
  }

  async pushed(): Promise<void> {}

  async clearFor(
    declared: DeclaredTool,
    call: ToolCall,
    intent: ApprovalIntent | null,
  ): Promise<Cleared> {
    const refusal = this.chat.toolRefusal(declared);

    if (refusal) {
      return { kind: 'dismissed', reason: ChatRefused.text(refusal) };
    }

    const needed = declared.approval;

    if (!needed) {
      return { kind: 'approved', edited: null, returned: async () => {} };
    }

    const { chat, check } = this.chat.clearFor({
      subject: ApprovalSubject.toolCall(call),
      needed,
      body: ChatMessageBody.of(ApprovalAsked.body(declared, call, needed)),
      intent,
      by: this.run.runId,
      at: this.clock.now(),
    });

    if (check.kind === 'dismissed') {
      return check;
    }

    if (check.kind === 'another-first') {
      return {
        kind: 'dismissed',
        reason: ChatRefused.text({
          kind: 'another-approval-first',
          tool: declared.tool,
        }),
      };
    }

    if (chat !== this.chat) {
      await this.chats.save(chat);
    }

    return check.kind === 'pending'
      ? check
      : {
          kind: 'approved',
          edited: check.edited,
          returned: () => this.returned(check.claimed),
        };
  }

  private async returned(at: MessagePosition): Promise<void> {
    await rereadingChatOnConflict(async () => {
      const chat = await this.chats.find(this.chat.id);

      if (chat) {
        await this.chats.save(chat.returnApproval(at));
      }
    });
  }

  async askToConnect(
    _declared: DeclaredTool,
    missing: ConnectionMissingDto,
  ): Promise<ConnectionAsked> {
    return {
      kind: 'denied',
      reason: ChatRefused.text(
        this.chat.connectionAskRefusal(missing.integrationName),
      ),
    };
  }

  async clearPermission(): Promise<PermissionCleared> {
    return 'dismissed';
  }

  async toolContext(tool: Tool): Promise<ChatToolContext> {
    return {
      kind: 'chat',
      runId: this.run.runId,
      workspaceId: this.chat.workspaceId,
      chatId: this.chat.id,
      teamId: this.chat.teamId,
      requester: this.chat.requester,
      approver: this.chat.approverOf(tool),
    };
  }
}
