import { ApplicationError } from '@shared-kernel/application/errors/application-error';

export class ModelKeySetMeanwhileError extends ApplicationError {
  readonly kind = 'conflict' as const;

  constructor() {
    super('Someone else has just set this key, so try again.');
    this.name = 'ModelKeySetMeanwhileError';
  }
}
