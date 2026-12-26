import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';
import type { ProposalOrigin } from '@work/domain/value-objects/proposal-origin.vo';

const named = (origin: ProposalOrigin): string =>
  origin.kind === 'chat'
    ? `Proposal ${origin.position.value} of chat ${origin.chatId.value}`
    : `Proposal ${origin.number} of task ${origin.taskId.value}`;

export class ProposalAlreadyOpenedError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(origin: ProposalOrigin) {
    super(`${named(origin)} has already been converted to a task.`);
    this.name = 'ProposalAlreadyOpenedError';
  }
}
