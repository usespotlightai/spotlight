import { InvalidIdentifierError } from '@shared-kernel/domain/exceptions/invalid-identifier.error';

export class ConfigChangeOutcomeId {
  private readonly kind = 'config-change-outcome';

  private constructor(readonly value: string) {}

  static of(value: string): ConfigChangeOutcomeId {
    if (value.trim().length === 0) {
      throw new InvalidIdentifierError('config change outcome');
    }
    return new ConfigChangeOutcomeId(value);
  }

  equals(other: ConfigChangeOutcomeId): boolean {
    return other instanceof ConfigChangeOutcomeId && this.value === other.value;
  }

  toString(): string {
    return this.value;
  }
}
