import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type {
  ConnectionMissingDto,
  ToolCallResultDto,
} from '@work/application/ports/integration-tool-calls.port';
import type { PersonRule } from '@work/domain/services/stricter-rule';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';
import type {
  DeclaredTool,
  ToolInput,
} from '@work/domain/value-objects/declared-tool.vo';
import type { ToolActingAs } from '@work/domain/value-objects/tool-acting-as.vo';
import type { ToolInputs } from '@work/domain/value-objects/tool-inputs.vo';

export interface TaskToolContext {
  readonly kind: 'task';
  readonly runId: RunId;
  readonly workspaceId: WorkspaceId;
  readonly taskId: TaskId;
  readonly stationId: StationId;
  readonly requester: UserId | null;
}

export interface ChatToolContext {
  readonly kind: 'chat';
  readonly runId: RunId;
  readonly workspaceId: WorkspaceId;
  readonly chatId: ChatId;
  readonly teamId: TeamId;
  readonly requester: UserId | null;
  // Who approved a call of the tool, while the run acts for nobody.
  readonly approver: UserId | null;
}

export type ToolContext = TaskToolContext | ChatToolContext;

/** What a tool finds out about an earlier call whose outcome Spotlight did not learn. */
export type ToolReconciliation =
  | { readonly kind: 'took-effect'; readonly output: unknown }
  | { readonly kind: 'no-effect' }
  | { readonly kind: 'unknown' };

export interface ResolvedTool {
  readonly declared: DeclaredTool;
  readonly actingAs: ToolActingAs | null;
  readonly missing: ConnectionMissingDto | null;
  readonly personRule: PersonRule | null;
  defaultFor(input: ToolInput): unknown;
  effectKey(inputs: ToolInputs): string | null;
  call(inputs: ToolInputs): Promise<ToolCallResultDto>;
  // Only a tool that can look up what an earlier call did has it. Spotlight calls it only for a claim older than the tool-call timeout (UnknownOutcomes.reconcilable), so the earlier call has ended; startedAt is when it was claimed.
  reconcile?(inputs: ToolInputs, startedAt: Date): Promise<ToolReconciliation>;
}
