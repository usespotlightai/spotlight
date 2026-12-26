import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class MixedRunnerImagesError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor() {
    super(
      'No single line includes all selected repositories, and the lines use different images. Configure the same image across lines or select fewer repositories.',
    );
    this.name = 'MixedRunnerImagesError';
  }
}
