import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class PersonToolPolicyVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(integration: string) {
    super(
      `Another request updated your tool rules for ${integration}. Reload and try again.`,
    );
    this.name = 'PersonToolPolicyVersionConflictError';
  }
}
