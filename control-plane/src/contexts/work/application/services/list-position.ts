import type { ContentHashPort } from '@work/application/ports/content-hash.port';
import type { ConversationViewer } from '@work/domain/services/conversation-audience';
import type { TeamStanding } from '@work/domain/value-objects/team-standing.vo';

const WRITTEN = /^(\d{1,15}(?:-\d{1,15})*)\.([0-9a-z]+(?:\.[0-9a-z]+)*)$/;

const reachOf = (standing: TeamStanding): string => {
  if (standing.takesTasks) {
    return 'member';
  }

  return standing.actsOnTasks ? 'actor' : 'reader';
};

// A list says what waits for its reader. That changes too when somebody who has a task can no longer act, or can again.
export const rightsOf = (
  { team, actors }: Pick<ConversationViewer, 'team' | 'actors'>,
  hash: ContentHashPort,
): readonly string[] => [
  reachOf(team),
  hash.sha256(actors.ids.join()).slice(0, 16),
];

export class ListPosition {
  private constructor(
    readonly sequences: readonly number[],
    private readonly drawing: string,
  ) {}

  static at(
    sequences: readonly number[],
    drawing: readonly string[],
  ): ListPosition {
    return new ListPosition(sequences, drawing.join('.'));
  }

  static parse(written: string | null): ListPosition | null {
    const found = WRITTEN.exec(written ?? '');

    return found
      ? new ListPosition(found[1].split('-').map(Number), found[2])
      : null;
  }

  drawnAs(other: ListPosition): boolean {
    return this.drawing === other.drawing;
  }

  toString(): string {
    return `${this.sequences.join('-')}.${this.drawing}`;
  }
}
