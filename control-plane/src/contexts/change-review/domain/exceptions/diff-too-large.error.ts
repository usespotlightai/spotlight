import { InvalidDiffError } from '@change-review/domain/exceptions/invalid-diff.error';

export class DiffTooLargeError extends InvalidDiffError {
  constructor(limit: string) {
    super(`must have at most ${limit}`);
    this.name = 'DiffTooLargeError';
  }
}
