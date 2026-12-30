import type { WorkspaceConnectionsPort } from '@github/application/ports/workspace-connections.port';
import type { RunnerReadinessPort } from '@runners/application/ports/runner-readiness.port';
import type { HarnessCatalogueEntry } from '@runs/application/ports/harness-launch.port';
import type {
  HarnessModelKeyFit,
  ModelKeysPort,
} from '@secrets/application/ports/model-keys.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { OWN_HOSTS } from '@work/application/rendering/setup-steps.fake-spec';
import { SetupStatus } from '@work/application/services/setup-status.service';
import { describe, expect, it, vi } from 'vitest';

const WORKSPACE = WorkspaceId.of('123e4567-e89b-42d3-a456-426614174001');

type Options = {
  connected?: boolean;
  harness?: boolean;
  platform?: boolean;
  selfService?: boolean;
  injectsSecrets?: boolean;
  defaultHarness?: string;
  fit?: Partial<HarnessModelKeyFit>;
  applied?: boolean;
};

const CATALOGUE = [
  partial<HarnessCatalogueEntry>({
    id: 'claude-code',
    name: 'Claude Code',
    harnessKeys: ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN'],
  }),
  partial<HarnessCatalogueEntry>({
    id: 'codex',
    name: 'Codex',
    harnessKeys: ['CODEX_API_KEY', 'OPENAI_API_KEY'],
  }),
];

const reading = (options: Options = {}) => {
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

  const modelKeys = {
    fitOf: vi.fn<ModelKeysPort['fitOf']>(async () => ({
      fits: false,
      providers: ['Anthropic'],
      otherProvider: null,
      ...options.fit,
    })),
  };

  const status = new SetupStatus(
    connections,
    runners,
    {
      catalogue: () => CATALOGUE,
      defaultHarness: () =>
        HarnessId.of(options.defaultHarness ?? 'claude-code'),
    },
    modelKeys,
    { changedAsCodeIn: vi.fn().mockResolvedValue(options.applied ?? false) },
  );

  return { status, modelKeys };
};

const read = (options: Options = {}) => reading(options).status.of(WORKSPACE);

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
      facts: OWN_HOSTS,
      otherProvider: null,
    });
  });

  it('says whether the deployment gives the workspace platform runners', async () => {
    await expect(read({ platform: true })).resolves.toMatchObject({
      facts: { runners: { platform: true } },
    });
  });

  it('says whether the workspace turns the platform runners on itself', async () => {
    await expect(read({ selfService: true })).resolves.toMatchObject({
      facts: { runners: { platform: false, selfService: true } },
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
  });

  it.each([true, false])(
    'has a model key only if one fits the default harness: %s',
    async (fits) => {
      const { status } = reading({ injectsSecrets: true, fit: { fits } });
      const state = { needsModelKey: true, hasModelKey: fits };

      await expect(status.of(WORKSPACE)).resolves.toMatchObject({ state });
      await expect(status.stateFor(WORKSPACE)).resolves.toMatchObject(state);
    },
  );

  it.each([
    [
      'claude-code',
      'Claude Code',
      ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN'],
    ],
    ['codex', 'Codex', ['CODEX_API_KEY', 'OPENAI_API_KEY']],
  ])(
    'asks for the keys that the default harness %s reads, and names it',
    async (defaultHarness, harness, keys) => {
      const { status, modelKeys } = reading({ defaultHarness });

      await expect(status.of(WORKSPACE)).resolves.toMatchObject({
        facts: { modelKey: { harness } },
      });
      expect(
        modelKeys.fitOf.mock.calls.map(([, asked]) =>
          asked.map((each) => each.value),
        ),
      ).toEqual([keys]);
    },
  );

  it('names the provider of a key that the default harness does not read', async () => {
    await expect(
      read({ fit: { otherProvider: 'OpenAI' } }),
    ).resolves.toMatchObject({ otherProvider: 'OpenAI' });
  });

  it('needs no model key for a default harness that reads no key which the step takes', async () => {
    const { status } = reading({
      injectsSecrets: true,
      fit: { providers: [] },
    });

    await expect(status.stateFor(WORKSPACE)).resolves.toMatchObject({
      needsModelKey: false,
    });
    await expect(status.listFor(WORKSPACE)).resolves.toMatchObject({
      needsModelKey: false,
    });
  });

  it('does not guess when the catalogue lacks the default harness', async () => {
    await expect(read({ defaultHarness: 'gone' })).rejects.toThrow('gone');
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
