import type { HarnessProfile } from '@configuration/domain/aggregates/harness-profile.aggregate';
import type { JudgeProfileOption } from '@configuration/domain/aggregates/team-judge.aggregate';

/** A harness profile as the team's judge would take it. */
export const judgeOptionOf = (profile: HarnessProfile): JudgeProfileOption => ({
  key: profile.key,
  sandboxVariables: profile.settings.sandboxEnv.map((each) => each.variable),
  native: profile.settings.native,
});
