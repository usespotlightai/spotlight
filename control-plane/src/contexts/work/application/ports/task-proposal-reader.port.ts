import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { ProposalView } from '@work/application/ports/proposal-view';

export const TASK_PROPOSAL_READER = Symbol('TASK_PROPOSAL_READER');

export interface TaskProposalAttachmentView {
  readonly id: string;
  readonly name: string;
  readonly contentType: string;
  readonly size: number;
}

export interface TaskProposalView {
  readonly number: number;
  readonly runId: string;
  readonly proposedAt: string;
  readonly attachments: readonly TaskProposalAttachmentView[];
  readonly proposal: ProposalView;
}

export interface TaskProposalReaderPort {
  ofTask(
    taskId: TaskId,
    runId: RunId | null,
  ): Promise<readonly TaskProposalView[]>;
}
