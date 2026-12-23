import type {
  WorkspaceAccessPort,
  WorkspaceMembership,
} from '@identity/application/ports/workspace-access.port';
import type { LineImagesPort } from '@lines/application/ports/line-images.port';
import { MIN_HOST_RELEASE } from '@runners/application/contracts/least-host-release.contract';
import type {
  HostCredentials,
  RunnerAuthenticatorPort,
} from '@runners/application/ports/runner-authenticator.port';
import type { RunnerReaderPort } from '@runners/application/ports/runner-reader.port';
import { MIN_RUNNER_RELEASE } from '@runs/application/contracts/least-runner-release.contract';
import type { HarnessLaunchPort } from '@runs/application/ports/harness-launch.port';
import { HostRequirementsHandler } from '@runs/application/queries/handlers/host-requirements.handler';
import {
  HarnessCatalogueHandler,
  ListHarnessesHandler,
} from '@runs/application/queries/handlers/list-harnesses.handler';
import { HostRequirementsQuery } from '@runs/application/queries/host.queries';
import { ListHarnessesQuery } from '@runs/application/queries/list-harnesses.query';
import { HeldHarnessKeys } from '@runs/application/services/held-harness-keys.service';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const launch = partial<HarnessLaunchPort>({
  catalogue: () => [
    {
      id: 'claude-code',
      name: 'Claude Code',
      executable: 'claude',
      efforts: ['low', 'high'],
      discovery: ['claude --version'],
      versionProbe: [],
      harnessKeys: ['CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY'],
    },
  ],
});

const handler = (member: boolean) => {
  const supportedModels = vi.fn(
    async () => new Map([['claude-code', ['claude-sonnet-5']]]),
  );
  const inWorkspace = vi.fn(async () =>
    member
      ? partial<WorkspaceMembership>({ workspaceId: WorkspaceId.of('ws_1') })
      : null,
  );

  return {
    supportedModels,
    inWorkspace,
    subject: new ListHarnessesHandler(
      launch,
      partial<WorkspaceAccessPort>({ inWorkspace }),
      partial<RunnerReaderPort>({ supportedModels }),
    ),
  };
};

describe('listing harnesses for a workspace', () => {
  it('offers only the models its own runners advertise', async () => {
    const { subject, supportedModels, inWorkspace } = handler(true);

    const listed = await subject.execute(
      new ListHarnessesQuery('acme', 'user_1'),
    );

    expect(inWorkspace).toHaveBeenCalledWith('acme', UserId.of('user_1'));
    expect(supportedModels).toHaveBeenCalledWith(WorkspaceId.of('ws_1'));
    expect(listed?.[0]?.models).toEqual([
      { id: 'claude-sonnet-5', name: 'claude-sonnet-5' },
    ]);
  });

  it('answers nothing to someone outside the workspace', async () => {
    const { subject, supportedModels } = handler(false);

    expect(
      await subject.execute(new ListHarnessesQuery('acme', 'user_1')),
    ).toBeNull();
    expect(supportedModels).not.toHaveBeenCalled();
  });

  it('tells a runner what to look for without any workspace’s models', async () => {
    const listed = await new HarnessCatalogueHandler(launch).execute();

    expect(listed).toEqual([
      expect.objectContaining({ id: 'claude-code', models: [] }),
    ]);
  });

  describe('for a host looking for what its runners should carry', () => {
    const authenticator: RunnerAuthenticatorPort = {
      authenticate: async (credential: HostCredentials) =>
        credential.bearer === 'pool-token'
          ? {
              source: { kind: 'pool', id: 'pool_1' },
              workspaceId: WorkspaceId.of('ws_1'),
              offer: RunnerOffer.none(),
              workingCopies: null,
            }
          : credential.bearer === 'store-pool-token'
            ? {
                source: { kind: 'pool', id: 'pool_2' },
                workspaceId: WorkspaceId.of('ws_1'),
                offer: RunnerOffer.none(),
                workingCopies: {
                  store: 's3://team-a',
                  base: 'base-v1',
                },
              }
            : null,
    };

    const requirements = (release: string | null = 'v0.7.0') => {
      const namedIn = vi.fn(async () => ['ghcr.io/acme/widgets:1']);

      return {
        namedIn,
        subject: new HostRequirementsHandler(
          launch,
          authenticator,
          { namedIn } satisfies LineImagesPort,
          { release },
          new HeldHarnessKeys(launch, {
            namesIn: async () => ['LINEAR_API_KEY', 'ANTHROPIC_API_KEY'],
            sandboxSecrets: async () => [],
          }),
        ),
      };
    };

    it('tells an authenticated host the control plane’s release, the least host and runner releases, the harnesses to look for, the images its workspace’s lines name and the harness keys its workspace holds', async () => {
      const { subject, namedIn } = requirements();

      expect(
        await subject.execute(
          new HostRequirementsQuery({ bearer: 'pool-token', trust: undefined }),
        ),
      ).toEqual({
        hostRelease: 'v0.7.0',
        hostMinimum: MIN_HOST_RELEASE,
        runnerMinimum: MIN_RUNNER_RELEASE,
        workingCopies: null,
        harnesses: [expect.objectContaining({ id: 'claude-code', models: [] })],
        images: ['ghcr.io/acme/widgets:1'],
        harnessKeys: ['ANTHROPIC_API_KEY'],
      });
      expect(namedIn).toHaveBeenCalledWith(WorkspaceId.of('ws_1'));
    });

    it('tells the host of a pool that keeps working copies in a store of its hosts where they are, so it claims only once its hook can serve the store', async () => {
      const { subject } = requirements();

      expect(
        await subject.execute(
          new HostRequirementsQuery({
            bearer: 'store-pool-token',
            trust: undefined,
          }),
        ),
      ).toMatchObject({
        workingCopies: {
          store: 's3://team-a',
          base: 'base-v1',
        },
      });
    });

    it('names no release for hosts to follow when the control plane runs a staging build, or does not know its release', async () => {
      for (const release of ['3d216a954c1e', 'develop', null]) {
        const { subject } = requirements(release);

        expect(
          await subject.execute(
            new HostRequirementsQuery({
              bearer: 'pool-token',
              trust: undefined,
            }),
          ),
        ).toMatchObject({ hostRelease: null });
      }
    });

    it('answers nothing to a host that no pool or trust accepts', async () => {
      const { subject, namedIn } = requirements();

      expect(
        await subject.execute(
          new HostRequirementsQuery({ bearer: 'stolen', trust: undefined }),
        ),
      ).toBeNull();
      expect(namedIn).not.toHaveBeenCalled();
    });
  });
});
