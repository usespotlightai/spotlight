import type { Dependents } from '@identity/domain/value-objects/dependents.vo';
import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class WorkspaceInUseError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(slug: string, dependents: Dependents) {
    super(
      dependents.isEmpty
        ? `Changes to workspace ${slug} are still in progress. Try again shortly.`
        : `Workspace ${slug} still has dependencies: ${dependents.described.join(', ')}`,
    );
    this.name = 'WorkspaceInUseError';
  }
}
