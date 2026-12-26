import { ApplicationError } from '@shared-kernel/application/errors/application-error';

export class ModelKeyRefusedError extends ApplicationError {
  readonly kind = 'invalid' as const;

  constructor(provider: string, because: 'refused' | 'no-models') {
    super(
      because === 'refused'
        ? `${provider} does not accept this key.`
        : `${provider} does not let this key read its models.`,
    );
    this.name = 'ModelKeyRefusedError';
  }
}
