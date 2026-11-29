import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class UnknownRunError extends DomainError {
  readonly kind = 'not-found' as const;

  constructor(runId: string) {
    super(
      `No run ${runId} held by this runner, or it fixes no correction pattern.`,
    );
    this.name = 'UnknownRunError';
  }
}
