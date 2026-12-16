import type { JudgesPort } from '@replays/application/ports/judges.port';
import {
  type JudgeProfile,
  type JudgeReading,
  TeamJudge,
} from '@replays/domain/value-objects/team-judge.vo';

export const A_JUDGE = TeamJudge.of({
  harness: 'claude-code',
  profile: 'careful',
  model: 'opus',
  effort: 'high',
});

export const A_JUDGE_PROFILE: JudgeProfile = {
  key: 'careful',
  rules: [],
  mcpServers: [],
  native: {},
  secrets: [],
  sandboxEnv: [],
};

/** Every team's judge reads as given: set to A_JUDGE unless a test says otherwise. */
export const judgesReading = (
  reading: () => JudgeReading = () => ({
    status: 'set',
    judge: A_JUDGE,
    profile: A_JUDGE_PROFILE,
  }),
): JudgesPort => ({ of: async () => reading() });
