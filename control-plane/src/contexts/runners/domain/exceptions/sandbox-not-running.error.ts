import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class SandboxNotRunningError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(key: string) {
    super(
      `The sandbox for ${key} didn’t respond. Try starting the server again.`,
    );
    this.name = 'SandboxNotRunningError';
  }
}
