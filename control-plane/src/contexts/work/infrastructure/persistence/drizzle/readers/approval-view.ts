import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { InboxApproval } from '@work/application/ports/inbox-reader.port';
import {
  toApprovalSubject,
  toEditedCall,
} from '@work/infrastructure/persistence/drizzle/repositories/approval-subject.rows';
import type { ApprovalRow } from '@work/infrastructure/persistence/drizzle/schemas/task.schema';

export const approvalOf = (
  parts: ApprovalRow | null,
  named: ReadonlyMap<string, { readonly name: string }>,
): InboxApproval | null => {
  if (!parts) {
    return null;
  }

  const subject = toApprovalSubject(parts.subject);

  return {
    kind: subject.kind,
    name: subject.name,
    because: parts.because,
    inputs: subject.writtenInputs,
    status: parts.status,
    edited: toEditedCall(parts)?.writtenInputs ?? null,
    intent: parts.intent ?? null,
    askedOf: nonEmpty(parts.askedOf)
      ? { id: parts.askedOf, name: named.get(parts.askedOf)?.name ?? '' }
      : null,
  };
};
