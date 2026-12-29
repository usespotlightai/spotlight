import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { ApprovalIntent } from '@work/domain/value-objects/approval-intent.vo';
import { Approval } from '@work/domain/value-objects/approval.vo';
import { approvalStageOf } from '@work/infrastructure/persistence/drizzle/mappers/approval-stage.mapper';
import {
  toApprovalSubject,
  toApprovalSubjectRow,
} from '@work/infrastructure/persistence/drizzle/repositories/approval-subject.rows';
import type { ApprovalRow } from '@work/infrastructure/persistence/drizzle/schemas/task.schema';

export const ApprovalMapper = {
  toDomain(row: ApprovalRow): Approval {
    return Approval.rehydrate({
      subject: toApprovalSubject(row.subject),
      at: nonEmpty(row.stationId) ? StationId.of(row.stationId) : null,
      because: row.because,
      stage: approvalStageOf(row),
      intent: nonEmpty(row.intent)
        ? ApprovalIntent.rehydrate(row.intent)
        : null,
      askedOf: nonEmpty(row.askedOf) ? UserId.of(row.askedOf) : null,
    });
  },

  toRow(approval: Approval): ApprovalRow {
    return {
      subject: toApprovalSubjectRow(approval.subject),
      stationId: approval.at?.value ?? null,
      because: approval.because,
      status: approval.status,
      decidedBy: approval.decided?.by.value ?? null,
      decidedAt: approval.decided?.at.toISOString() ?? null,
      reason: approval.decided?.reason ?? null,
      spent: approval.spent,
      edited: approval.edited?.inputs.values ?? null,
      intent: approval.intent?.value ?? null,
      askedOf: approval.askedOf?.value ?? null,
    };
  },
};
