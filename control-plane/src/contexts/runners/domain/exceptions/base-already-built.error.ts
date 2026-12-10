import { spokenDuration } from '@runners/domain/services/spoken-duration';
import { BASE_NAME_REUSE_MS } from '@runners/domain/value-objects/base-build.vo';
import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class BaseAlreadyBuiltError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(name: string, store: string) {
    super(
      `A base named ${name} was built in store ${store} in the last ${spokenDuration(BASE_NAME_REUSE_MS)}. Choose another name.`,
    );
    this.name = 'BaseAlreadyBuiltError';
  }
}
