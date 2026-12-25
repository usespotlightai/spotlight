import { ApplicationError } from '@shared-kernel/application/errors/application-error';

export class JsonTooDeepError extends ApplicationError {
  readonly kind = 'invalid' as const;

  constructor(what: string, mostLevels: number) {
    super(
      `${what} has more than ${mostLevels} levels of lists and objects inside each other.`,
    );
    this.name = 'JsonTooDeepError';
  }
}
