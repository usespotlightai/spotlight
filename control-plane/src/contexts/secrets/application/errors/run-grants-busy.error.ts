import { ApplicationError } from '@shared-kernel/application/errors/application-error';

export class RunGrantsBusyError extends ApplicationError {
  readonly kind = 'unavailable' as const;

  constructor(runId: string) {
    super(
      `Too many requests change the secret grants of run ${runId} at the same time. Please try again.`,
    );
    this.name = 'RunGrantsBusyError';
  }
}
