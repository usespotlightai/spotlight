import { TeamJudge } from '@replays/domain/value-objects/team-judge.vo';

/** A team judge that can judge, for specs that start replays. */
export const A_TEAM_JUDGE = TeamJudge.of({
  harness: 'claude-code',
  profile: 'careful',
  model: 'claude-opus-5-5',
  effort: 'high',
});
