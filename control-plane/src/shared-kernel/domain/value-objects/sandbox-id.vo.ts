import { InvalidIdentifierError } from '@shared-kernel/domain/exceptions/invalid-identifier.error';

export class SandboxId {
  private readonly kind = 'sandbox';

  private constructor(readonly value: string) {}

  static isWellFormed(value: string): boolean {
    return value.trim().length > 0;
  }

  static of(value: string): SandboxId {
    if (!SandboxId.isWellFormed(value)) {
      throw new InvalidIdentifierError('sandbox');
    }

    return new SandboxId(value);
  }

  equals(other: SandboxId): boolean {
    return other instanceof SandboxId && this.value === other.value;
  }

  toString(): string {
    return this.value;
  }
}
