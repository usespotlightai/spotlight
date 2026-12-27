import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class RoutineManagedInTerraformError extends DomainError {
  readonly kind = 'not-allowed' as const;

  constructor(title: string) {
    super(`${title} is managed in Terraform. Please change it there.`);
    this.name = 'RoutineManagedInTerraformError';
  }
}
