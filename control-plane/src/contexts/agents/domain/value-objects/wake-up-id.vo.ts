import { InvalidIdentifierError } from '@shared-kernel/domain/exceptions/invalid-identifier.error';

export class WakeUpId {
  private readonly kind = 'wake-up';

  private constructor(readonly value: string) {}

  static of(value: string): WakeUpId {
    if (value.trim().length === 0) {
      throw new InvalidIdentifierError('wake-up');
    }

    return new WakeUpId(value);
  }

  equals(other: WakeUpId): boolean {
    return other instanceof WakeUpId && this.value === other.value;
  }
}
