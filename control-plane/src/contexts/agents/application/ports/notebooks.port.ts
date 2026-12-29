import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export const NOTEBOOKS = Symbol('NOTEBOOKS');

export type NotebookAuthor =
  | { readonly kind: 'run'; readonly runId: RunId }
  | { readonly kind: 'person'; readonly userId: UserId };

export interface NotebookView {
  readonly revision: number;
  readonly body: string;
}

export interface NotebooksPort {
  // Null before the first revision.
  current(agentId: AgentId): Promise<NotebookView | null>;

  // `base` is the revision that the author read, or 0 for none. Refuses, with a conflict, when there is a newer one.
  // Gives back the number of the new revision.
  revise(written: {
    readonly agentId: AgentId;
    readonly base: number;
    readonly body: string;
    readonly by: NotebookAuthor;
  }): Promise<number>;
}
