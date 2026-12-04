import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class SandboxPortsVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(sandboxId: string) {
    super(
      `The ports of sandbox ${sandboxId} changed since you loaded them. Please reload and try again.`,
    );
    this.name = 'SandboxPortsVersionConflictError';
  }
}
