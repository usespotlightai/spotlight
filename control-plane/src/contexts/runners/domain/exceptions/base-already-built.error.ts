import { GONE_RETENTION_MS } from '@runners/domain/aggregates/sandbox.aggregate';
import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';
import { spokenDuration } from '@shared-kernel/domain/spoken-duration';

export class BaseAlreadyBuiltError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(name: string, store: string) {
    super(
      `A base named ${name} was built in store ${store} in the last ${spokenDuration(GONE_RETENTION_MS)}. Choose another name.`,
    );
    this.name = 'BaseAlreadyBuiltError';
  }
}
