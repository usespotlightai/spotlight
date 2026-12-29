import { ApplicationError } from '@shared-kernel/application/errors/application-error';

const MESSAGES = {
  'token-without-end':
    'The JWT names no end that Spotlight accepts. Its exp must be a number of seconds since 1970, not milliseconds, and at most ten years from now. Without an end, anyone who has read the JWT could send it again for as long as its key is published.',
  'token-over': 'The JWT is over: its exp is in the past.',
  'token-not-begun':
    'The JWT has not begun: its nbf is in the future, or is no number of seconds since 1970.',
} as const;

/** A delivery with a JWT that the service signed, but that is not to be taken at this time. */
export class DeliveryTokenOutOfTimeError extends ApplicationError {
  readonly kind = 'invalid' as const;

  constructor(readonly reason: keyof typeof MESSAGES) {
    super(MESSAGES[reason]);
    this.name = 'DeliveryTokenOutOfTimeError';
  }
}
