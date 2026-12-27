import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class HostInUseError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(hostId: string) {
    super(
      `Host ${hostId} is active in another pool or trust. Stop it there or give it a separate state directory.`,
    );
    this.name = 'HostInUseError';
  }
}
