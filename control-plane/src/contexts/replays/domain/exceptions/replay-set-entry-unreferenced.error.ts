import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class ReplaySetEntryUnreferencedError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(runId: string) {
    super(`Run ${runId} has no accepted change to compare with.`);
    this.name = 'ReplaySetEntryUnreferencedError';
  }
}
