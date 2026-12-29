import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import type { HookResourcesPort } from '@integrations/application/ports/hook-resources.port';
import type { PlannedHookReadings } from '@integrations/application/services/planned-hook-readings.service';
import { HookConfigs } from '@integrations/infrastructure/acl/hook-configs.adapter';
import { compileHook } from '@integrations/infrastructure/hooks/hook.compile';
import { writtenHookDocumentOf } from '@integrations/infrastructure/hooks/written-hook-document';
import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const TEAM = TeamId.of('team_1');

const storedOf = (written: Record<string, unknown>) => {
  const compiled = compileHook(written, new CelExpressionEngine());

  if (!compiled.ok) {
    throw new Error(JSON.stringify(compiled.problems));
  }

  return compiled.document.fields;
};

const configsOf = (definition: Readonly<Record<string, unknown>>) =>
  new HookConfigs(
    {
      withId: async () => ({
        id: 'hook_1',
        teamId: TEAM,
        key: 'dba',
        version: 1,
        definition: definition,
        written: writtenHookDocumentOf('dba', definition),
      }),
      at: async () => null,
      ofTeam: async () => [],
    } satisfies HookResourcesPort,
    partial<TeamDirectoryPort>({
      find: async () => ({
        id: TEAM,
        key: 'core',
        name: 'Core',
        workspaceId: WorkspaceId.of('workspace_1'),
        members: [],
      }),
    }),
    partial<PlannedHookReadings>({}),
  );

const HOOK = {
  key: 'dba',
  on: 'pull-request.merged',
  match: { paths: ['db/migrations/**'] },
  signing: { oidc: { audience: 'https://dba.example.com' } },
};

describe('HookConfigs', () => {
  it('names the from and runners of a request only when they were written', async () => {
    const config = await configsOf(
      storedOf({
        ...HOOK,
        steps: [
          { name: 'unwritten', request: { url: 'https://dba.example.com/a' } },
          {
            name: 'written',
            request: { url: 'https://dba.example.com/b', from: 'spotlight' },
          },
          {
            name: 'placed',
            request: {
              url: 'https://dba.example.com/c',
              from: 'network',
              runners: ['vpc-internal'],
            },
          },
        ],
      }),
    ).withId('hook_1');

    expect(config?.steps).toEqual([
      {
        name: 'unwritten',
        request: {
          url: 'https://dba.example.com/a',
          headers: {},
          body: undefined,
          from: null,
          runners: [],
        },
      },
      {
        name: 'written',
        request: {
          url: 'https://dba.example.com/b',
          headers: {},
          body: undefined,
          from: 'spotlight',
          runners: [],
        },
      },
      {
        name: 'placed',
        request: {
          url: 'https://dba.example.com/c',
          headers: {},
          body: undefined,
          from: 'network',
          runners: ['vpc-internal'],
        },
      },
    ]);
  });

  it('names the failure and timeout only when they were written', async () => {
    const steps = [{ name: 'tell', request: { url: 'https://a.example.com' } }];
    const unwritten = await configsOf(storedOf({ ...HOOK, steps })).withId(
      'hook_1',
    );
    const written = await configsOf(
      storedOf({ ...HOOK, steps, failure: 'continue', timeoutSeconds: 10 }),
    ).withId('hook_1');

    expect(unwritten).toMatchObject({ failure: null, timeoutSeconds: null });
    expect(written).toMatchObject({ failure: 'continue', timeoutSeconds: 10 });
  });

  it('reads the match block and signing the hook was written with', async () => {
    const config = await configsOf(
      storedOf({
        ...HOOK,
        steps: [{ name: 'tell', request: { url: 'https://a.example.com' } }],
      }),
    ).withId('hook_1');

    expect(config).toMatchObject({
      address: 'core/dba',
      on: 'pull-request.merged',
      match: {
        tools: [],
        lines: [],
        stations: [],
        repositories: [],
        paths: ['db/migrations/**'],
      },
      signing: { oidc: { audience: 'https://dba.example.com' } },
    });
  });
});

describe('HookConfigs.mayFireAt', () => {
  const recordOf = (key: string, match: Record<string, unknown>) => ({
    definition: { match },
    id: `hook_${key}`,
    teamId: TEAM,
    key,
    version: 1,
    written: writtenHookDocumentOf(
      key,
      storedOf({
        key,
        on: 'task.moved',
        match,
        signing: HOOK.signing,
        steps: [
          { name: 'tell', call: 'linear.comment', with: {} },
          { name: 'post', request: { url: 'https://dba.example.com/a' } },
        ],
      }),
    ),
  });
  const configs = new HookConfigs(
    {
      withId: async () => null,
      at: async () => null,
      ofTeam: async () => [
        recordOf('everywhere', {}),
        recordOf('on-build', { lines: ['delivery'], stations: ['build'] }),
        recordOf('on-review', { stations: ['code-review'] }),
        recordOf('other-line', { lines: ['incident'] }),
      ],
    } satisfies HookResourcesPort,
    partial<TeamDirectoryPort>({ find: async () => null }),
    partial<PlannedHookReadings>({}),
  );

  it('names the live and planned hooks that may fire at a station, with the integrations they call', async () => {
    expect(
      await configs.mayFireAt(
        TEAM,
        { lineKey: 'delivery', stationKey: 'build' },
        [
          { key: 'on-review', lines: [], stations: ['build'] },
          { key: 'added', lines: [], stations: [] },
          { key: 'added-elsewhere', lines: ['incident'], stations: [] },
        ],
      ),
    ).toEqual([
      { key: 'everywhere', integrations: ['linear'] },
      { key: 'on-build', integrations: ['linear'] },
      { key: 'on-review', integrations: ['linear'] },
      { key: 'added', integrations: [] },
    ]);
  });
});

describe('HookConfigs.startingAt and readPlanned', () => {
  const BRIEF = {
    key: 'brief',
    on: 'run.starting',
    match: { stations: ['build'] },
    steps: [{ name: 'read', call: 'clairic.extract', with: { id: '1' } }],
    brief: 'The failing test',
  };
  const reordered = {
    brief: BRIEF.brief,
    steps: [{ with: { id: '1' }, call: 'clairic.extract', name: 'read' }],
    match: { stations: ['build'] },
    on: 'run.starting',
    key: 'brief',
  };
  const configsReading = (planned: Readonly<Record<string, unknown>>) => {
    const compiled = compileHook(planned, new CelExpressionEngine());

    return new HookConfigs(
      {
        withId: async () => null,
        at: async () => null,
        ofTeam: async () => [
          {
            id: 'hook_brief',
            teamId: TEAM,
            key: 'brief',
            version: 1,
            definition: storedOf(BRIEF),
            written: writtenHookDocumentOf('brief', storedOf(BRIEF)),
          },
        ],
      } satisfies HookResourcesPort,
      partial<TeamDirectoryPort>({ find: async () => null }),
      partial<PlannedHookReadings>({
        read: async () => [
          {
            key: 'brief',
            problems: [],
            replayable: true,
            document: compiled.ok ? compiled.document : null,
          },
        ],
      }),
    );
  };
  const station = { lineKey: 'delivery', stationKey: 'build' };
  const writtenOf = (
    hooks: readonly { readonly written: string | null }[],
  ): readonly (string | null)[] => hooks.map(({ written }) => written);

  it('writes a planned hook equal to the live one, in any key order, as the live one', async () => {
    const configs = configsReading(reordered);
    const live = await configs.startingAt(TEAM, station);
    const planned = await configs.readPlanned(TEAM, [
      { key: 'brief', definition: reordered, removed: false },
    ]);

    expect(writtenOf(live)).toHaveLength(1);
    expect(writtenOf(planned)).toEqual(writtenOf(live));
  });

  it('writes a planned hook that changed apart from the live one', async () => {
    const changed = { ...BRIEF, brief: 'The passing test' };
    const configs = configsReading(changed);
    const live = await configs.startingAt(TEAM, station);
    const planned = await configs.readPlanned(TEAM, [
      { key: 'brief', definition: changed, removed: false },
    ]);

    expect(writtenOf(planned)).toHaveLength(1);
    expect(writtenOf(planned)).not.toContain(null);
    expect(writtenOf(planned)).not.toEqual(writtenOf(live));
  });
});
