import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class UsageDetectionScheduleVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor() {
    super('The usage detection schedule has changed. Reload and try again.');
    this.name = 'UsageDetectionScheduleVersionConflictError';
  }
}
