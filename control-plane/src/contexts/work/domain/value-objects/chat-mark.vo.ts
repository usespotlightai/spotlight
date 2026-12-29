import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { Mark } from '@work/domain/value-objects/mark.vo';

export class ChatMark {
  private constructor(
    readonly mark: Mark,
    readonly finds: boolean,
    // The team whose connection reads the place. Null when it is the team of the chat.
    readonly via: TeamId | null,
  ) {}

  static finding(mark: Mark): ChatMark {
    return new ChatMark(mark, true, null);
  }

  static ambient(mark: Mark): ChatMark {
    return new ChatMark(mark, false, null);
  }

  static of(mark: Mark, finds: boolean, via: TeamId | null = null): ChatMark {
    return new ChatMark(mark, finds, via);
  }

  readBy(team: TeamId): ChatMark {
    return new ChatMark(this.mark, this.finds, team);
  }

  equals(other: ChatMark): boolean {
    return (
      this.finds === other.finds &&
      this.mark.equals(other.mark) &&
      (this.via === null
        ? other.via === null
        : other.via !== null && this.via.equals(other.via))
    );
  }
}
