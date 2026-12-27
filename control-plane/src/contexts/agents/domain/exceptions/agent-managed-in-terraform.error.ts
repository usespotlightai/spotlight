import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class AgentManagedInTerraformError extends DomainError {
  readonly kind = 'not-allowed' as const;

  constructor(name: string) {
    super(`${name} is managed in Terraform. Please change it there.`);
    this.name = 'AgentManagedInTerraformError';
  }
}
