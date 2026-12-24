import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class MixedRunnerImagesError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor() {
    super(
      'No line has all these repositories, and their lines run in different images. Please give the lines one image, or choose fewer repositories.',
    );
    this.name = 'MixedRunnerImagesError';
  }
}
