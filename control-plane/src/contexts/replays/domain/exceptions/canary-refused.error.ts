import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class CanaryRefusedError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(
    readonly reason: string,
    detail: string | null,
  ) {
    super(
      `The canary did not start: ${reason}${detail === null ? '' : ` (${detail})`}.`,
    );
    this.name = 'CanaryRefusedError';
  }
}
