import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type {
  ApprovalStage,
  Decided,
} from '@work/domain/value-objects/approval.vo';
import type { ToolCall } from '@work/domain/value-objects/tool-call.vo';
import { toEditedCall } from '@work/infrastructure/persistence/drizzle/repositories/approval-subject.rows';
import type { ApprovalRow } from '@work/infrastructure/persistence/drizzle/schemas/task.schema';

type StoredApproval = Omit<ApprovalRow, 'status'> & {
  readonly status: string;
};

const inconsistent = (problem: string): InconsistentStateError =>
  new InconsistentStateError('approval', problem);

const decidedOf = (row: StoredApproval): Decided | null =>
  nonEmpty(row.decidedBy) && nonEmpty(row.decidedAt)
    ? {
        by: UserId.of(row.decidedBy),
        at: new Date(row.decidedAt),
        reason: row.reason ?? '',
      }
    : null;

const unapprovedOnly = (row: StoredApproval, edited: ToolCall | null): void => {
  if (edited) {
    throw inconsistent(`carries edits while ${row.status}`);
  }

  if (row.spent) {
    throw inconsistent(`was spent while ${row.status}`);
  }
};

export const approvalStageOf = (row: StoredApproval): ApprovalStage => {
  const decided = decidedOf(row);
  const edited = toEditedCall(row);

  switch (row.status) {
    case 'pending':
      if (decided) {
        throw inconsistent('is pending with a decision');
      }

      unapprovedOnly(row, edited);

      return { kind: row.status };
    case 'dismissed':
      if (!decided) {
        throw inconsistent('is dismissed without a decision');
      }

      unapprovedOnly(row, edited);

      return { kind: row.status, decided };
    case 'approved':
      if (!decided) {
        throw inconsistent('is approved without a decision');
      }

      return { kind: row.status, decided, spent: row.spent, edited };
    default:
      throw inconsistent(`has an unknown status ${row.status}`);
  }
};
