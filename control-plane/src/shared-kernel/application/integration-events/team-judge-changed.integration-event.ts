export const TEAM_JUDGE_CHANGED = 'configuration.team-judge-changed.v1';

// A team's judge, or a harness profile it may judge with, was set or changed: judging held for the team may run now.
export type TeamJudgeChangedIntegrationEvent = {
  readonly kind: typeof TEAM_JUDGE_CHANGED;
  readonly teamId: string;
};
