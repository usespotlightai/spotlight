import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class MaintenanceSlotsFullError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(maxOpen: number) {
    super(
      `The line already has ${maxOpen} open maintenance ${maxOpen === 1 ? 'task' : 'tasks'}. Finish one first, or raise maintenance.max_open.`,
    );
    this.name = 'MaintenanceSlotsFullError';
  }
}
