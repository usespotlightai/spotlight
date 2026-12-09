import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class ReplaySetEntryDroppedError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(runId: string) {
    super(`Run ${runId} was dropped from the replay set.`);
    this.name = 'ReplaySetEntryDroppedError';
  }
}
