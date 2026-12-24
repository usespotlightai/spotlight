import type { TeamStanding } from '@work/domain/value-objects/team-standing.vo';

const WRITTEN = /^(\d{1,15}(?:-\d{1,15})*)\.([0-9a-z]+(?:\.[0-9a-z]+)*)$/;

export const rightsOf = (standing: TeamStanding): string => {
  if (standing.takesTasks) {
    return 'member';
  }

  return standing.actsOnTasks ? 'actor' : 'reader';
};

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
