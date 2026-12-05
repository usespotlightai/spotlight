import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class SandboxNotRunningError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(key: string) {
    super(
      `The sandbox of ${key} did not answer, so its server could not start. Please try again.`,
    );
    this.name = 'SandboxNotRunningError';
  }
}
