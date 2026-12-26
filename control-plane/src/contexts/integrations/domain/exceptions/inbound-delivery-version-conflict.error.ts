import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class InboundDeliveryVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(id: string) {
    super(`Inbound delivery ${id} has changed. Try again.`);
    this.name = 'InboundDeliveryVersionConflictError';
  }
}
