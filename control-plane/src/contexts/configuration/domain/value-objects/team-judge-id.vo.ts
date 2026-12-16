import { InvalidIdentifierError } from '@shared-kernel/domain/exceptions/invalid-identifier.error';

export class TeamJudgeId {
  private readonly kind = 'team-judge';

  private constructor(readonly value: string) {}

  static of(value: string): TeamJudgeId {
    if (value.trim().length === 0) {
      throw new InvalidIdentifierError('team judge');
    }

    return new TeamJudgeId(value);
  }

  equals(other: TeamJudgeId): boolean {
    return other instanceof TeamJudgeId && this.value === other.value;
  }

  toString(): string {
    return this.value;
  }
}
