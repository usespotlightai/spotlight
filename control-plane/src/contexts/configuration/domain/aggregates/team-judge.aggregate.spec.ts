import { TeamJudge } from '@configuration/domain/aggregates/team-judge.aggregate';
import { TeamJudgeCreated } from '@configuration/domain/events/team-judge-created.event';
import { TeamJudgeDeleted } from '@configuration/domain/events/team-judge-deleted.event';
import { TeamJudgeUpdated } from '@configuration/domain/events/team-judge-updated.event';
import { InvalidTeamJudgeError } from '@configuration/domain/exceptions/invalid-team-judge.error';
import { TeamJudgeVersionConflictError } from '@configuration/domain/exceptions/team-judge-version-conflict.error';
import type { JudgeHarnessCheck } from '@configuration/domain/services/judge-harness-check';
import { JudgeChoice } from '@configuration/domain/value-objects/judge-choice.vo';
import { TeamJudgeId } from '@configuration/domain/value-objects/team-judge-id.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { changeActorIn } from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { Effort } from '@shared-kernel/domain/value-objects/effort.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { HarnessModel } from '@shared-kernel/domain/value-objects/harness-model.vo';
import { ProfileKey } from '@shared-kernel/domain/value-objects/profile-key.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { describe, expect, it } from 'vitest';

const TEAM = TeamId.of('team_1');
const ID = TeamJudgeId.of('judge_1');
const BY = changeActorIn();

const choice = (profile = 'careful', effort = 'high') =>
  JudgeChoice.of({
    harness: HarnessId.of('claude-code'),
    profile: ProfileKey.of(profile),
    model: HarnessModel.of('claude-opus-5-5'),
    effort: Effort.of(effort),
  });

const RUNNABLE: JudgeHarnessCheck = {
  problemOf: () => null,
  keysOf: () => ['ANTHROPIC_API_KEY'],
  toolsIn: () => [],
};

const setting = (
  picked = choice(),
  harnesses: JudgeHarnessCheck = RUNNABLE,
  carefulSandbox: readonly string[] = [],
) => ({
  choice: picked,
  profiles: [
    {
      key: ProfileKey.of('careful'),
      sandboxVariables: carefulSandbox,
      native: {},
    },
    { key: ProfileKey.of('quick'), sandboxVariables: [], native: {} },
  ],
  harnesses,
});

const stored = () =>
  TeamJudge.rehydrate({ id: ID, teamId: TEAM, choice: choice(), version: 2 });

describe('TeamJudge', () => {
  it('sets the judge on a profile of the team', () => {
    const set = TeamJudge.set({ ...setting(), id: ID, teamId: TEAM, by: BY });

    expect(set.isNew).toBe(true);
    expect(set.runsWith(ProfileKey.of('careful'))).toBe(true);
    expect(set.pullEvents()).toEqual([expect.any(TeamJudgeCreated)]);
  });

  it('refuses a profile whose harness sign-in only reaches the sandbox, which a judge does not get', () => {
    expect(() =>
      TeamJudge.set({
        ...setting(choice(), RUNNABLE, ['GH_TOKEN', 'ANTHROPIC_API_KEY']),
        id: ID,
        teamId: TEAM,
        by: BY,
      }),
    ).toThrow(
      'Judges can’t use sandbox environment variables. Save ANTHROPIC_API_KEY as a workspace secret with the same name.',
    );
  });

  it('sets the judge on a profile whose sandbox carries other variables, which the judge does without', () => {
    expect(
      TeamJudge.set({
        ...setting(choice(), RUNNABLE, ['GH_TOKEN']),
        id: ID,
        teamId: TEAM,
        by: BY,
      }).isNew,
    ).toBe(true);
  });

  it('refuses a profile the team does not have', () => {
    expect(() =>
      TeamJudge.set({
        ...setting(choice('missing')),
        id: ID,
        teamId: TEAM,
        by: BY,
      }),
    ).toThrow(InvalidTeamJudgeError);
  });

  it('refuses a model alias, which drifts to whatever model is newest', () => {
    expect(() =>
      TeamJudge.set({
        ...setting(
          JudgeChoice.of({
            harness: HarnessId.of('claude-code'),
            profile: ProfileKey.of('careful'),
            model: HarnessModel.of('opus'),
            effort: Effort.of('high'),
          }),
        ),
        id: ID,
        teamId: TEAM,
        by: BY,
      }),
    ).toThrow(
      'Use a model ID such as claude-opus-5-5 instead of the alias opus.',
    );
  });

  it('refuses a judge no runner can start', () => {
    expect(() =>
      TeamJudge.set({
        ...setting(choice(), {
          keysOf: () => [],
          toolsIn: () => [],
          problemOf: () => ({
            field: 'harness',
            reason: 'No runner offers claude-code.',
          }),
        }),
        id: ID,
        teamId: TEAM,
        by: BY,
      }),
    ).toThrow('No runner offers claude-code.');
  });

  it('records a change of judge, and nothing for the same one', () => {
    expect(stored().update(setting(), BY).pullEvents()).toEqual([]);
    expect(
      stored()
        .update(setting(choice('quick', 'max')), BY)
        .pullEvents(),
    ).toEqual([expect.any(TeamJudgeUpdated)]);
  });

  it('checks the version it was read at', () => {
    expect(() => stored().assertVersion(1)).toThrow(
      TeamJudgeVersionConflictError,
    );
  });

  it('is deleted once and not changed after', () => {
    const deleted = stored().delete(BY);

    expect(deleted.pullEvents()).toEqual([expect.any(TeamJudgeDeleted)]);
    expect(() => deleted.update(setting(), BY)).toThrow(InconsistentStateError);
  });

  it('refuses a judge whose profile starts tools in its native settings, naming them', () => {
    expect(() =>
      TeamJudge.set({
        ...setting(choice(), {
          ...RUNNABLE,
          toolsIn: () => ['hooks', 'mcpServers'],
        }),
        id: ID,
        teamId: TEAM,
        by: BY,
      }),
    ).toThrow(
      'Judges can’t use tools. Remove hooks, mcpServers from the profile’s native settings for claude-code.',
    );
  });
});
