import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class MemoryFolderNotWritableError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(readonly setId: string) {
    super(
      `Spotlight cannot write to the folder memory set ${setId} sends, so it cannot open a pull request there.`,
    );
    this.name = 'MemoryFolderNotWritableError';
  }
}
