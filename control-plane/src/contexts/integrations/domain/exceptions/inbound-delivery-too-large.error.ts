import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class InboundDeliveryTooLargeError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(
    id: string,
    readonly mostBytes: number,
  ) {
    super(
      `Inbound delivery ${id} takes more than ${mostBytes / 1024 / 1024} MB once it is stored.`,
    );
    this.name = 'InboundDeliveryTooLargeError';
  }
}
