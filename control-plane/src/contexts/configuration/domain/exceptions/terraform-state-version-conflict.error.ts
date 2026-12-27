import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class TerraformStateVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(name: string) {
    super(
      `Terraform state ${name} changed during this request. Run the command again.`,
    );
    this.name = 'TerraformStateVersionConflictError';
  }
}
