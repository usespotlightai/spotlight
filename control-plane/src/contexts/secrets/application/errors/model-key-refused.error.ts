import { ApplicationError } from '@shared-kernel/application/errors/application-error';

export class ModelKeyRefusedError extends ApplicationError {
  readonly kind = 'invalid' as const;

  constructor(provider: string, because: 'refused' | 'no-models') {
    super(
      because === 'refused'
        ? `${provider} doesn’t accept this key.`
        : `${provider} doesn’t let this key read its models.`,
    );
    this.name = 'ModelKeyRefusedError';
  }
}
