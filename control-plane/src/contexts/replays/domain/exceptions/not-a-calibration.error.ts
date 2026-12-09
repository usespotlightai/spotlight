import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class NotACalibrationError extends DomainError {
  readonly kind = 'not-found' as const;

  constructor(replayId: string) {
    super(`Replay ${replayId} is not a calibration of its station.`);
    this.name = 'NotACalibrationError';
  }
}
