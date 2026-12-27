import type { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { ApprovalNeeded } from '@work/domain/value-objects/approval-needed.vo';

export const actsAsItsApprover = (tool: Tool): ApprovalNeeded =>
  ApprovalNeeded.of(tool.value, 'It acts as the person who approves it.');
