import { canaryTermsFor } from '@lines/application/ports/canary-terms.fake-spec';
import type { LineResourcesPort } from '@lines/application/ports/line-resources.port';
import type { PublishedLineViewsPort } from '@lines/application/ports/published-line-views.port';
import type { CatalogDenials } from '@lines/application/services/catalog-denials.service';
import { PublishedLines } from '@lines/application/services/published-lines.service';
import type { LineRepository } from '@lines/domain/repositories/line.repository';
import { createLine } from '@lines/domain/services/reconcile-line';
import { LineDefinitionRendering } from '@lines/infrastructure/lines/line-definition-rendering';
import { LineCompiler } from '@lines/infrastructure/lines/line.compile';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { dottedOf } from '@shared-kernel/domain/value-objects/field-path.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const LINE = LineId.of('line_1');
const WORKSPACE = WorkspaceId.of('ws_1');

const BUILD = {
  key: 'build',
  name: 'Build',
  prompt: 'Build it.',
  tools: ['pull-request'],
  ends: true,
};

const published = () => {
  const compiler = new LineCompiler(canaryTermsFor());
  const rendering = new LineDefinitionRendering();
  const compiled = compiler.compile({
    key: 'delivery',
    name: 'Delivery',
    maintenance: { station: 'build' },
    stations: [
      { key: 'backlog', name: 'Backlog', kind: 'backlog', passesTo: ['build'] },
      BUILD,
      { key: 'completed', name: 'Completed', kind: 'completed' },
    ],
  });

  if (!compiled.ok) {
    throw new Error(compiled.problems.map((each) => each.reason).join('; '));
  }

  let made = 0;
  const ids = { generate: () => `id_${(made += 1)}` };
  const line = createLine({
    identity: { id: LINE, workspaceId: WORKSPACE, teamId: TeamId.of('team_1') },
    plan: compiled.line,
    newId: ids.generate,
    by: ChangeActor.spotlight(WORKSPACE),
  });

  return new PublishedLines(
    partial<LineRepository>({ find: async () => line }),
    partial<PublishedLineViewsPort>({}),
    partial<LineResourcesPort>({
      withId: async () => ({
        id: line.id.value,
        version: line.version,
        teamId: line.teamId,
        key: line.key.value,
        definition: rendering.definitionOf(line),
      }),
    }),
    compiler,
    rendering,
    partial<CatalogDenials>({ deniedIn: async () => [] }),
    ids,
    { sha256: (text) => text },
  );
};

const previewOf = (block: unknown) =>
  published().preview({
    lineId: LINE,
    stationKey: StationKey.of('build'),
    block,
  });

describe('PublishedLines', () => {
  it('previews a station’s block on the line it is part of', async () => {
    const preview = await previewOf({ ...BUILD, prompt: 'Test it first.' });

    expect(preview.ok && preview.line.stations[1]?.agentPrompt).toBe(
      'Test it first.',
    );
  });

  it('says why a block does not fit where the line maintains itself at a station that could no longer open a pull request', async () => {
    const preview = await previewOf({ ...BUILD, tools: [] });

    expect(
      preview.ok ||
        preview.problems.map(({ field, reason }) => [dottedOf(field), reason]),
    ).toEqual([
      ['maintenance.station', expect.stringContaining('names Build')],
    ]);
  });
});
