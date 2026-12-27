import { InvalidIdentifierError } from '@shared-kernel/domain/exceptions/invalid-identifier.error';

export class RoutineId {
  private readonly kind = 'routine';

  private constructor(readonly value: string) {}

  static of(value: string): RoutineId {
    if (value.trim().length === 0) {
      throw new InvalidIdentifierError('routine');
    }

    return new RoutineId(value);
  }

  equals(other: RoutineId): boolean {
    return other instanceof RoutineId && this.value === other.value;
  }
}
