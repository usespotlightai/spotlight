import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import type { LineDefinition } from '@lines/application/contracts/line-definition.contract';
import type { KeptWorkingCopyStoresPort } from '@lines/application/ports/kept-working-copy-stores.port';
import type { LineRecord } from '@lines/application/ports/line-resources.port';
import { LineViews } from '@lines/application/services/line-views.service';
import { Line } from '@lines/domain/aggregates/line.aggregate';
import { Station } from '@lines/domain/entities/station.entity';
import type { LineRepository } from '@lines/domain/repositories/line.repository';
import { MaintenancePolicy } from '@lines/domain/value-objects/maintenance-policy.vo';
import { StationColor } from '@lines/domain/value-objects/station-color.vo';
import { StationRoutes } from '@lines/domain/value-objects/station-routes.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { FieldPath } from '@shared-kernel/domain/value-objects/field-path.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const recordNaming = (store: string | null): LineRecord => ({
  id: 'line_1',
  version: 1,
  teamId: TeamId.of('team_1'),
  key: 'delivery',
  definition: partial<LineDefinition>(
    store === null ? {} : { workingCopies: { store } },
  ),
});

const views = new LineViews(
  partial<TeamDirectoryPort>({}),
  partial<KeptWorkingCopyStoresPort>({}),
  partial<LineRepository>({}),
);

const kept = [WorkingCopyStoreName.of('pando-eu')];

describe('LineViews', () => {
  it('warns of a store that no runner pool or trust in the workspace keeps', () => {
    expect(
      views.onTeam(recordNaming('pando-us'), 'platform', kept).warnings,
    ).toEqual([
      expect.objectContaining({
        path: 'lines/delivery',
        severity: 'warning',
      }),
    ]);
  });

  it('does not warn of a kept store, or of a line that names none', () => {
    expect(
      views.onTeam(recordNaming('pando-eu'), 'platform', kept).warnings,
    ).toEqual([]);
    expect(views.onTeam(recordNaming(null), 'platform', []).warnings).toEqual(
      [],
    );
  });

  it('warns, at maintenance.station, of a maintenance station from which no pull request can open, gives a heads-up for one that hands its tasks on, and says nothing of one that opens pull requests (R7-6)', () => {
    const station = (
      key: string,
      name: string,
      position: number,
      over: {
        kind?: 'backlog' | 'work' | 'completed';
        passesTo?: string[];
        tools?: string[];
      } = {},
    ) =>
      Station.of({
        id: StationId.of(key),
        key: StationKey.of(key),
        name: StationName.of(name),
        position,
        kind: over.kind ?? 'work',
        color: StationColor.of('#a3a8b0'),
        routes: StationRoutes.of({
          stations: (over.passesTo ?? []).map(StationId.of),
        }),
        tools: (over.tools ?? []).map((each) => Tool.of(each)),
      });
    const lab = (named: string, glossaryPassesTo: string[]) =>
      Line.rehydrate({
        id: LineId.of('line_1'),
        workspaceId: WorkspaceId.of('ws_1'),
        teamId: TeamId.of('team_1'),
        key: LineKey.of('lab'),
        name: LineName.of('Lab'),
        stations: [
          station('backlog', 'Backlog', 0, { kind: 'backlog' }),
          station('glossary', 'Glossary', 1, { passesTo: glossaryPassesTo }),
          station('fixes', 'Fixes', 2, { tools: ['pull-request'] }),
          station('completed', 'Completed', 3, { kind: 'completed' }),
        ],
        maintenance: MaintenancePolicy.withDefaults({ station: named }),
        version: 1,
      });
    const warnings = (line: Line) =>
      views.onTeam(recordNaming(null), 'platform', [], line).warnings;

    expect(warnings(lab('glossary', []))).toEqual([
      expect.objectContaining({
        path: 'lines/delivery',
        field: FieldPath.of(['maintenance', 'station']),
        severity: 'warning',
        reason: expect.stringContaining(
          'Maintenance tasks go to Glossary. Glossary cannot open a pull request, and no station it passes to can',
        ) as unknown,
      }),
    ]);
    expect(warnings(lab('glossary', ['fixes']))).toEqual([
      expect.objectContaining({
        field: FieldPath.of(['maintenance', 'station']),
        severity: 'warning',
        reason:
          "Heads-up, not an error: Glossary has no pull-request tool, so its maintenance fixes reach a pull request only if its agent hands them to Fixes. Check that Glossary's prompt takes on any fix.",
      }),
    ]);
    expect(warnings(lab('fixes', []))).toEqual([]);
  });
});
