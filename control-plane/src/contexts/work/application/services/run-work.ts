import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { GitService } from '@work/application/dto/git-call.dto';
import type { ConnectionMissingDto } from '@work/application/ports/integration-tool-calls.port';
import type { ToolContext } from '@work/application/ports/integration-tools.port';
import type { ApprovalIntent } from '@work/domain/value-objects/approval-intent.vo';
import type { Attachment } from '@work/domain/value-objects/attachment.vo';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';
import type { DeclaredTool } from '@work/domain/value-objects/declared-tool.vo';
import type { HarnessPermission } from '@work/domain/value-objects/harness-permission.vo';
import type { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import type { RefUpdate } from '@work/domain/value-objects/ref-update.vo';
import type { ToolCall } from '@work/domain/value-objects/tool-call.vo';
import type { ToolInputs } from '@work/domain/value-objects/tool-inputs.vo';
import type { UnattendedLimit } from '@work/domain/value-objects/unattended-limit';

export type Cleared =
  | {
      readonly kind: 'approved';
      readonly edited: ToolInputs | null;
      returned(): Promise<void>;
    }
  | { readonly kind: 'pending' }
  | { readonly kind: 'dismissed'; readonly reason: string };

export type PermissionCleared = Cleared['kind'];

export type ConnectionAsked =
  | { readonly kind: 'asked' }
  | { readonly kind: 'denied'; readonly reason: string };

// Where a run publishes an artifact. The one place that says why the run may only read and propose.
export interface ArtifactSource {
  readonly chatId: ChatId;
  readonly limit: UnattendedLimit | null;
}

export interface RunWork {
  readonly workspaceId: WorkspaceId;
  acknowledgeUpTo(position: number, at: Date): Promise<void>;
  attachment(attachmentId: string): Attachment | null;
  // Null for a run that is not in a chat.
  readonly artifactSource: ArtifactSource | null;
  repositoryNamed(
    name: string,
    service: GitService,
  ): Promise<Repository | null>;
  readonly limitsPushes: boolean;
  // Null where the push may go. In a chat, the run then also has the branches until it ends, so ask only for a push that is
  // about to go.
  pushRefusal(
    repository: Repository,
    updates: readonly RefUpdate[],
  ): Promise<string | null>;
  // Before a push is carried.
  pushing(): Promise<void>;
  pushed(repository: Repository, updates: readonly RefUpdate[]): Promise<void>;
  toolContext(tool: Tool): Promise<ToolContext>;
  clearFor(
    declared: DeclaredTool,
    call: ToolCall,
    intent: ApprovalIntent | null,
  ): Promise<Cleared>;
  askToConnect(
    declared: DeclaredTool,
    missing: ConnectionMissingDto,
  ): Promise<ConnectionAsked>;
  clearPermission(
    permission: HarnessPermission,
    session: HarnessSession | null,
  ): Promise<PermissionCleared>;
}
