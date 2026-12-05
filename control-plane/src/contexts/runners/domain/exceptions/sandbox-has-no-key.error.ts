import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class SandboxHasNoKeyError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(sandboxId: string) {
    super(
      `Sandbox ${sandboxId} works for no task or chat, so it keeps no servers.`,
    );
    this.name = 'SandboxHasNoKeyError';
  }
}
