import type { DefinedIntegrationsPort } from '@integrations/application/ports/defined-integrations.port';
import type {
  HookRecord,
  HookResourcesPort,
} from '@integrations/application/ports/hook-resources.port';
import type {
  HookRuntimePort,
  ListeningHook,
} from '@integrations/application/ports/hook-runtime.port';
import type {
  IntegrationRuntimePort,
  ResolvedTool,
} from '@integrations/application/ports/integration-runtime.port';
import { PlannedHookReadings } from '@integrations/application/services/planned-hook-readings.service';
import { ActsAs } from '@integrations/domain/value-objects/acts-as.vo';
import { HookKey } from '@integrations/domain/value-objects/hook-key.vo';
import type { Integration } from '@integrations/domain/value-objects/integration.vo';
import type { ProvidedTool } from '@integrations/domain/value-objects/provided-tool.vo';
import { HookCompiler } from '@integrations/infrastructure/hooks/hook-compiler';
import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { describe, expect, it } from 'vitest';

const TEAM = TeamId.of('team_1');

const READ_ONLY = new Set(['clairic.extract']);

const compiler = new HookCompiler(new CelExpressionEngine());

const hookOf = (
  key: string,
  call: string,
  on = 'run.starting',
): Record<string, unknown> => ({
  key,
  on,
  ...(on === 'tool.using' ? { match: { tools: ['linear.comment'] } } : {}),
  steps: [{ name: 'read', call, with: {} }],
});

const writtenOf = (definition: Record<string, unknown>) => {
  const parsed = compiler.compile(definition);

  if (!parsed.ok) {
    throw new Error(JSON.stringify(parsed.problems));
  }

  return parsed.hook;
};

const readings = () =>
  new PlannedHookReadings(
    compiler,
    partial<HookRuntimePort>({
      listening: async () => [
        partial<ListeningHook>({
          key: HookKey.of('brief'),
          written: writtenOf(hookOf('brief', 'clairic.extract')),
        }),
      ],
    }),
    partial<HookResourcesPort>({
      ofTeam: async () =>
        ['brief', 'tickets'].map((key) => partial<HookRecord>({ key })),
    }),
    partial<DefinedIntegrationsPort>({ ofTeam: async () => [] }),
    partial<IntegrationRuntimePort>({
      lookupTool: async (_definitions, tool) =>
        partial<ResolvedTool>({
          provided: partial<ProvidedTool>({
            tool,
            readOnly: READ_ONLY.has(tool.value),
            approval: null,
          }),
          integration: partial<Integration>({ actsAs: ActsAs.team() }),
        }),
    }),
  );

describe('PlannedHookReadings', () => {
  it('says which planned hooks a replay can run: on run.starting, calling only read-only tools, as planned and as live', async () => {
    const read = await readings().read(TEAM, [
      {
        key: 'extract',
        definition: hookOf('extract', 'clairic.extract'),
        removed: false,
      },
      {
        key: 'ticket',
        definition: hookOf('ticket', 'linear.create-issue'),
        removed: false,
      },
      {
        key: 'tickets',
        definition: hookOf('tickets', 'clairic.extract'),
        removed: false,
      },
      {
        key: 'late',
        definition: hookOf('late', 'clairic.extract', 'tool.using'),
        removed: false,
      },
      { key: 'brief', definition: null, removed: true },
      { key: 'unknown', definition: null, removed: false },
    ]);

    expect(read.map(({ key, replayable }) => [key, replayable])).toEqual([
      ['extract', true],
      ['ticket', false],
      ['tickets', false],
      ['late', false],
      ['brief', true],
      ['unknown', false],
    ]);
    expect(read.every((each) => each.problems.length === 0)).toBe(true);
  });

  it('names what no hook is saved with in a planned hook', async () => {
    const [read] = await readings().read(TEAM, [
      {
        key: 'dba',
        definition: {
          ...hookOf('dba', 'clairic.extract', 'pull-request.opening'),
          match: { paths: ['./db/', 'docs//'] },
        },
        removed: false,
      },
    ]);

    expect(read.problems.map((each) => each.field.rendered)).toEqual([
      'match.paths[0]',
      'match.paths[1]',
    ]);
  });

  it('names the problems of a planned hook that does not compile, or that names another hook', async () => {
    const [broken, other] = await readings().read(TEAM, [
      {
        key: 'extract',
        definition: { key: 'extract', on: 'run.starting', steps: 'none' },
        removed: false,
      },
      {
        key: 'extract-two',
        definition: hookOf('extract', 'clairic.extract'),
        removed: false,
      },
    ]);

    expect(broken.problems.length).toBeGreaterThan(0);
    expect(broken.replayable).toBe(false);
    expect(other.problems.map((each) => each.reason)).toEqual([
      'is extract, but the plan changes hook extract-two',
    ]);
  });
});
