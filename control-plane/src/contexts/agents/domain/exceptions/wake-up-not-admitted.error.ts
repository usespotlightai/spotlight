import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class WakeUpNotAdmittedError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(state: string) {
    super(`This wake-up can’t start a run because it’s ${state}.`);
    this.name = 'WakeUpNotAdmittedError';
  }
}
