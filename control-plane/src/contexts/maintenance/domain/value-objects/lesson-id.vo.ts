import { InvalidIdentifierError } from '@shared-kernel/domain/exceptions/invalid-identifier.error';

export class LessonId {
  private readonly kind = 'lesson';

  private constructor(readonly value: string) {}

  static of(value: string): LessonId {
    if (value.trim().length === 0) {
      throw new InvalidIdentifierError('lesson');
    }
    return new LessonId(value);
  }

  equals(other: LessonId): boolean {
    return other instanceof LessonId && this.value === other.value;
  }

  toString(): string {
    return this.value;
  }
}
