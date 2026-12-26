import { ApplicationError } from '@shared-kernel/application/errors/application-error';

export class StationNotKnownYetError extends ApplicationError {
  readonly kind = 'conflict' as const;

  constructor(stationId: string) {
    super(`Station ${stationId} isn’t available yet. Try again shortly.`);
    this.name = 'StationNotKnownYetError';
  }
}
