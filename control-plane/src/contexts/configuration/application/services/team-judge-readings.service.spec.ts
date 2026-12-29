import { TeamJudgeReadings } from '@configuration/application/services/team-judge-readings.service';
import { HarnessProfile } from '@configuration/domain/aggregates/harness-profile.aggregate';
import { TeamJudge } from '@configuration/domain/aggregates/team-judge.aggregate';
import type { JudgeHarnessCheck } from '@configuration/domain/services/judge-harness-check';
import { HarnessProfileId } from '@configuration/domain/value-objects/harness-profile-id.vo';
import { JudgeChoice } from '@configuration/domain/value-objects/judge-choice.vo';
import { ProfileSettings } from '@configuration/domain/value-objects/profile-settings.vo';
import { TeamJudgeId } from '@configuration/domain/value-objects/team-judge-id.vo';
import { Effort } from '@shared-kernel/domain/value-objects/effort.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { HarnessModel } from '@shared-kernel/domain/value-objects/harness-model.vo';
import { ProfileKey } from '@shared-kernel/domain/value-objects/profile-key.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { describe, expect, it } from 'vitest';

const TEAM = TeamId.of('team_1');

const JUDGE = TeamJudge.rehydrate({
  id: TeamJudgeId.of('judge_1'),
  teamId: TEAM,
  choice: JudgeChoice.of({
    harness: HarnessId.of('claude-code'),
    profile: ProfileKey.of('careful'),
    model: HarnessModel.of('claude-opus-5-5'),
    effort: Effort.of('high'),
  }),
  version: 1,
});

const CAREFUL = HarnessProfile.rehydrate({
  id: HarnessProfileId.of('profile_1'),
  teamId: TEAM,
  key: ProfileKey.of('careful'),
  settings: ProfileSettings.fromRaw({
    permissions: { allow: ['read'], ask: [], deny: [] },
    mcpServers: [],
    native: {},
    secrets: [],
    env: {},
  }),
  version: 1,
});

const RUNNABLE: JudgeHarnessCheck = {
  problemOf: () => null,
  keysOf: () => ['ANTHROPIC_API_KEY'],
  toolsIn: () => [],
};

const reading = (
  judge: TeamJudge | null,
  profiles: readonly HarnessProfile[] = [CAREFUL],
  harnesses: JudgeHarnessCheck = RUNNABLE,
) =>
  new TeamJudgeReadings(
    {
      withId: async () => judge,
      ofTeam: async () => judge,
      save: async () => {},
    },
    {
      withId: async () => null,
      ofTeam: async () => profiles,
      save: async () => {},
    },
    harnesses,
  ).of(TEAM);

const SETTING = {
  harness: 'claude-code',
  profile: 'careful',
  model: 'claude-opus-5-5',
  effort: 'high',
};

describe('TeamJudgeReadings', () => {
  it('reads no judge, and never a default, for a team that set none', async () => {
    await expect(reading(null)).resolves.toEqual({ status: 'unset' });
  });

  it('reads the judge with the profile it runs with', async () => {
    await expect(reading(JUDGE)).resolves.toMatchObject({
      status: 'set',
      judge: SETTING,
      profile: { key: 'careful', secrets: [], sandboxEnv: [] },
    });
  });

  it('reads a judge whose profile is gone as unusable', async () => {
    await expect(reading(JUDGE, [])).resolves.toEqual({
      status: 'unusable',
      judge: SETTING,
      reason: 'Harness profile careful not found on this team.',
    });
  });

  it('reads a judge no runner can start as unusable', async () => {
    await expect(
      reading(JUDGE, [CAREFUL], {
        keysOf: () => [],
        toolsIn: () => [],
        problemOf: () => ({
          field: 'harness',
          reason: 'No runner offers claude-code.',
        }),
      }),
    ).resolves.toEqual({
      status: 'unusable',
      judge: SETTING,
      reason: 'No runner offers claude-code.',
    });
  });
});
