import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class SecretsNotAllowedError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(runId: string) {
    super(
      `Run ${runId} uses secrets, and the operator does not let the platform pool use secrets now. The run waits in the queue again, so this runner does nothing more for it.`,
    );
    this.name = 'SecretsNotAllowedError';
  }
}
