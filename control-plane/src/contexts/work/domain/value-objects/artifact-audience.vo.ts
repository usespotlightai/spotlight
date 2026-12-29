import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

// Who opens an artifact: one person, or everybody on the team.
export class ArtifactAudience {
  private constructor(readonly person: UserId | null) {}

  static only(person: UserId): ArtifactAudience {
    return new ArtifactAudience(person);
  }

  static team(): ArtifactAudience {
    return new ArtifactAudience(null);
  }

  get isTeam(): boolean {
    return this.person === null;
  }

  equals(other: ArtifactAudience): boolean {
    return this.person === null
      ? other.person === null
      : other.person !== null && this.person.equals(other.person);
  }
}
