import { TeamActors } from '@work/domain/value-objects/team-actors.vo';

// Whoever has a task can act on its team.
export const everybodyActs: TeamActors = Object.assign(TeamActors.nobody(), {
  includes: () => true,
});
