import type { WorkspaceConnectionsPort } from '@github/application/ports/workspace-connections.port';
import type { RunnerReadinessPort } from '@runners/application/ports/runner-readiness.port';
import type { ModelKeysPort } from '@secrets/application/ports/model-keys.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { SetupStatus } from '@work/application/services/setup-status.service';
import { describe, expect, it, vi } from 'vitest';

const WORKSPACE = WorkspaceId.of('123e4567-e89b-42d3-a456-426614174001');

type Options = {
  connected?: boolean;
  harness?: boolean;
  platform?: boolean;
  selfService?: boolean;
  injectsSecrets?: boolean;
  modelKey?: boolean;
  applied?: boolean;
};

const read = (options: Options = {}) => {
  const connections = partial<WorkspaceConnectionsPort>({
    isConnected: vi.fn().mockResolvedValue(options.connected ?? false),
  });

  const runners = partial<RunnerReadinessPort>({
    readyToRun: vi.fn().mockResolvedValue(options.harness ?? false),
    hasPlatformRunners: vi.fn().mockResolvedValue(options.platform ?? false),
    platformPoolInjectsSecrets: vi
      .fn()
      .mockResolvedValue(options.injectsSecrets ?? false),
    platformPoolSelfService: () => options.selfService ?? false,
  });

  const modelKeys = partial<ModelKeysPort>({
    usableIn: vi.fn().mockResolvedValue(options.modelKey ?? false),
  });

  return new SetupStatus(connections, runners, modelKeys, {
    changedAsCodeIn: vi.fn().mockResolvedValue(options.applied ?? false),
  }).of(WORKSPACE);
};

describe('SetupStatus', () => {
  it('says a team that has done nothing has done nothing', async () => {
    await expect(read()).resolves.toEqual({
      state: {
        connectedToGitHub: false,
        hasHarness: false,
        needsModelKey: false,
        hasModelKey: false,
        configured: false,
      },
      runners: { platform: false, selfService: false },
    });
  });

  it('says whether the deployment gives the workspace platform runners', async () => {
    await expect(read({ platform: true })).resolves.toMatchObject({
      runners: { platform: true },
    });
  });

  it('says whether the workspace turns the platform runners on itself', async () => {
    await expect(read({ selfService: true })).resolves.toMatchObject({
      runners: { platform: false, selfService: true },
    });
  });

  it('reads back the setup status of a workspace', async () => {
    await expect(
      read({ connected: true, harness: true }),
    ).resolves.toMatchObject({
      state: { connectedToGitHub: true, hasHarness: true },
    });
  });

  it('has no harness where nothing is ready to run', async () => {
    await expect(
      read({ connected: true, harness: false }),
    ).resolves.toMatchObject({ state: { hasHarness: false } });
  });

  it('needs a model key where the platform pool gives runs their secrets', async () => {
    await expect(read({ injectsSecrets: true })).resolves.toMatchObject({
      state: { needsModelKey: true, hasModelKey: false },
    });
    await expect(
      read({ injectsSecrets: true, modelKey: true }),
    ).resolves.toMatchObject({
      state: { needsModelKey: true, hasModelKey: true },
    });
  });

  it('is not configured before the workspace’s configuration changes as code', async () => {
    await expect(read({ applied: false })).resolves.toMatchObject({
      state: { configured: false },
    });
  });

  it('is configured once the workspace’s configuration changes as code', async () => {
    await expect(read({ applied: true })).resolves.toMatchObject({
      state: { configured: true },
    });
  });
});
