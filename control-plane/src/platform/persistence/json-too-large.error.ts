import { ApplicationError } from '@shared-kernel/application/errors/application-error';

export class JsonTooLargeError extends ApplicationError {
  readonly kind = 'invalid' as const;

  constructor(what: string, mostBytes: number) {
    super(
      `${what} takes more than ${Math.ceil(mostBytes / 1024 / 1024)} MB with each number written out in full, as in 1000000 for 1e6. Please send less at once.`,
    );
    this.name = 'JsonTooLargeError';
  }
}
