import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

// The people who can act on the tasks of a team now: its members and the admins of its workspace, without those who are suspended.
export class TeamActors {
  private constructor(private readonly people: ReadonlySet<string>) {}

  static of(people: readonly UserId[]): TeamActors {
    return new TeamActors(new Set(people.map((each) => each.value)));
  }

  static nobody(): TeamActors {
    return new TeamActors(new Set());
  }

  get ids(): readonly string[] {
    return [...this.people].sort();
  }

  includes(person: UserId): boolean {
    return this.people.has(person.value);
  }

  // Who has a task stays its assignee, but decides who is asked only while they can act on the team.
  assigneeWhoCounts(assigned: UserId | null): UserId | null {
    return assigned && this.includes(assigned) ? assigned : null;
  }

  // The task has an assignee, who cannot act on the team, so what it asks goes to the team.
  standInFor(assigned: UserId | null): boolean {
    return assigned !== null && !this.includes(assigned);
  }

  equals(other: TeamActors): boolean {
    return (
      this.people.size === other.people.size &&
      [...this.people].every((each) => other.people.has(each))
    );
  }
}
