import { ApplicationError } from '@shared-kernel/application/errors/application-error';

/** The workspace has no connection to the service that the work needs, until a person connects it. */
export abstract class NotConnectedError extends ApplicationError {
  readonly kind = 'invalid' as const;
}
