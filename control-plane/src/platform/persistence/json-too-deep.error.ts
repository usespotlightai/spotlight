import { ApplicationError } from '@shared-kernel/application/errors/application-error';

export class JsonTooDeepError extends ApplicationError {
  readonly kind = 'invalid' as const;

  constructor(what: string, mostLevels: number) {
    super(
      `${what} exceeds the limit of ${mostLevels} nested levels of lists and objects.`,
    );
    this.name = 'JsonTooDeepError';
  }
}
