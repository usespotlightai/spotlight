import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { TeamWelcomesPort } from '@work/application/ports/team-welcomes.port';
import { OnboardingHandler } from '@work/application/queries/handlers/onboarding.handler';
import { OnboardingQuery } from '@work/application/queries/onboarding.query';
import { OWN_HOSTS } from '@work/application/rendering/setup-steps.fake-spec';
import type { SetupStatus } from '@work/application/services/setup-status.service';
import type { WorkAccess } from '@work/application/services/work-access.service';
import { SETUP_STEPS, type SetupState } from '@work/domain/services/setup-list';
import { describe, expect, it, vi } from 'vitest';

type Options = {
  member?: boolean;
  state?: Partial<SetupState>;
  origin?: 'sign-up' | 'configuration';
  welcomed?: boolean;
};

const nothing: SetupState = {
  connectedToGitHub: false,
  hasHarness: false,
  needsModelKey: false,
  hasModelKey: false,
  configured: false,
};

const handler = (options: Options = {}) => {
  const access = partial<WorkAccess>({
    seenTeam: vi.fn().mockResolvedValue(
      options.member === false
        ? null
        : {
            teamId: TeamId.of('team_1'),
            workspaceId: WorkspaceId.of('ws_1'),
            slug: 'acme',
            teamKey: 'platform',
            origin: options.origin ?? 'sign-up',
          },
    ),
  });

  const setup = partial<SetupStatus>({
    of: vi.fn().mockResolvedValue({
      state: { ...nothing, ...options.state },
      facts: OWN_HOSTS,
      otherProvider: null,
    }),
  });

  const welcomes = partial<TeamWelcomesPort>({
    welcomed: vi.fn().mockResolvedValue(options.welcomed ?? true),
  });

  return new OnboardingHandler(access, setup, welcomes);
};

const read = (options: Options = {}) =>
  handler(options).execute(new OnboardingQuery('team_1', 'user_1'));

const step = (of: Awaited<ReturnType<typeof read>>, key: string) =>
  of?.steps.find((each) => each.key === key);

describe('OnboardingHandler', () => {
  it('answers with nothing where the team is not the caller’s', async () => {
    await expect(read({ member: false })).resolves.toBeNull();
  });

  it('tells whether Spotlight has welcomed a team made at sign-up yet', async () => {
    await expect(read()).resolves.toMatchObject({ provisioning: 'done' });
    await expect(read({ welcomed: false })).resolves.toMatchObject({
      provisioning: 'pending',
    });
  });

  it('reads a team made by configuration as set up at once', async () => {
    await expect(
      read({ origin: 'configuration', welcomed: false }),
    ).resolves.toMatchObject({ provisioning: 'done' });
  });

  it('offers the list as the things it names', async () => {
    const onboarding = await read();

    expect(onboarding?.steps.map((each) => each.key)).toEqual([
      'github',
      'harness',
      'configuration',
    ]);
    expect(onboarding?.steps.every((each) => !each.done)).toBe(true);
  });

  it('asks for a model key only where the workspace needs one', async () => {
    const onboarding = await read({ state: { needsModelKey: true } });

    expect(onboarding?.steps.map((each) => each.key)).toEqual([...SETUP_STEPS]);
    expect(step(onboarding, 'model-key')?.done).toBe(false);
  });

  it('ticks a step off once it has been taken', async () => {
    const onboarding = await read({ state: { hasHarness: true } });

    expect(step(onboarding, 'harness')?.done).toBe(true);
    expect(step(onboarding, 'github')?.done).toBe(false);
  });
});
