import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export type MaintenanceField = 'station' | 'maxOpen' | 'file';

export class InvalidMaintenancePolicyError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(
    readonly field: MaintenanceField,
    reason: string,
  ) {
    super(`Maintenance ${field} ${reason}.`);
    this.name = 'InvalidMaintenancePolicyError';
  }
}
