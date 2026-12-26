import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class EgressTokenInUseError extends DomainError {
  readonly kind = 'invalid' as const;

  readonly field = 'token';

  readonly because = 'is already in use. Use a separate token for each egress';

  constructor() {
    super(
      'Another egress already uses this token. Use a separate token for each egress.',
    );
    this.name = 'EgressTokenInUseError';
  }
}
