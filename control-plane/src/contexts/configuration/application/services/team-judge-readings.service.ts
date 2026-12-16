import { HarnessProfileMapper } from '@configuration/application/mappers/harness-profile.mapper';
import { judgeOptionOf } from '@configuration/application/mappers/judge-profile-option';
import type {
  JudgeProfileSettings,
  TeamJudgeReading,
  TeamJudgeReadingsPort,
} from '@configuration/application/ports/team-judge-readings.port';
import type { HarnessProfile } from '@configuration/domain/aggregates/harness-profile.aggregate';
import type { HarnessProfileRepository } from '@configuration/domain/repositories/harness-profile.repository';
import type { TeamJudgeRepository } from '@configuration/domain/repositories/team-judge.repository';
import type { JudgeHarnessCheck } from '@configuration/domain/services/judge-harness-check';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

const settingsOf = (profile: HarnessProfile): JudgeProfileSettings => ({
  key: profile.key.value,
  rules: profile.settings.rules.map((rule) => ({
    decision: rule.decision,
    kind: rule.kind,
    pattern: rule.pattern,
  })),
  mcpServers: HarnessProfileMapper.servers(profile.settings),
  native: profile.settings.native,
  secrets: profile.settings.secrets.map((each) => each.value),
  sandboxEnv: profile.settings.sandboxEnv.map(({ variable, secret }) => ({
    variable,
    secret: secret.value,
  })),
});

const SET_THE_JUDGE = "Set the team's judge in Terraform.";

export class TeamJudgeReadings implements TeamJudgeReadingsPort {
  constructor(
    private readonly judges: TeamJudgeRepository,
    private readonly profiles: HarnessProfileRepository,
    private readonly harnesses: JudgeHarnessCheck,
  ) {}

  async of(teamId: TeamId): Promise<TeamJudgeReading> {
    const judge = await this.judges.ofTeam(teamId);

    if (!judge) {
      return { status: 'unset' };
    }

    const { choice } = judge;
    const setting = {
      harness: choice.harness.value,
      profile: choice.profile.value,
      model: choice.model.value,
      effort: choice.effort.value,
    };
    const profiles = await this.profiles.ofTeam(teamId);
    const problem = judge.problemWith(
      profiles.map(judgeOptionOf),
      this.harnesses,
    );
    const profile = profiles.find((each) => judge.runsWith(each.key));

    return problem || !profile
      ? {
          status: 'unusable',
          judge: setting,
          reason: problem?.reason ?? SET_THE_JUDGE,
        }
      : { status: 'set', judge: setting, profile: settingsOf(profile) };
  }
}
