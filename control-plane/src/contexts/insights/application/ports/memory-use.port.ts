import type { TeamWindow } from '@insights/application/ports/insights-reader.port';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const MEMORY_USE = Symbol('INSIGHTS_MEMORY_USE');

interface ForgottenMemoryView {
  readonly revisionId: string;
  readonly key: string;
  readonly body: string;
  readonly reason: string;
  readonly at: Date;
}

export interface TeamMemoryUseView {
  readonly standingCount: number;
  readonly forgotten: readonly ForgottenMemoryView[];
}

export interface MemoryView {
  readonly revisionId: string;
  readonly key: string;
  readonly body: string;
}

export interface MemoryUsePort {
  between(window: TeamWindow): Promise<TeamMemoryUseView>;

  described(
    workspaceId: WorkspaceId,
    revisions: readonly string[],
  ): Promise<ReadonlyMap<string, MemoryView>>;
}
