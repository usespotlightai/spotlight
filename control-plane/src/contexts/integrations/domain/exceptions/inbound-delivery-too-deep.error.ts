import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class InboundDeliveryTooDeepError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(mostLevels: number) {
    super(
      `The body has more than ${mostLevels} levels of lists and objects inside each other.`,
    );
    this.name = 'InboundDeliveryTooDeepError';
  }
}
