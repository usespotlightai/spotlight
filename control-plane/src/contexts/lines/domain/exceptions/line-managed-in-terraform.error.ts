import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class LineManagedInTerraformError extends DomainError {
  readonly kind = 'not-allowed' as const;

  constructor(key: string) {
    super(`Terraform manages line ${key}. Change its default agent there.`);
    this.name = 'LineManagedInTerraformError';
  }
}
