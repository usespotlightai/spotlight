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

  it('warns, at maintenance.station, of a maintenance station that cannot open a pull request itself (R7-6)', () => {
    const NAMES: Record<string, string> = {
      backlog: 'Backlog',
      glossary: 'Glossary',
      fixes: 'Fixes',
      completed: 'Completed',
    };
    const station = (
      key: string,
      position: number,
      tools: string[] = [],
      kind: 'backlog' | 'work' | 'completed' = 'work',
    ) =>
      Station.of({
        id: StationId.of(key),
        key: StationKey.of(key),
        name: StationName.of(NAMES[key] ?? key),
        position,
        kind,
        color: StationColor.of('#a3a8b0'),
        routes: StationRoutes.of({
          stations: key === 'glossary' ? [StationId.of('fixes')] : [],
        }),
        tools: tools.map((each) => Tool.of(each)),
      });
    const lab = (named: string) =>
      Line.rehydrate({
        id: LineId.of('line_1'),
        workspaceId: WorkspaceId.of('ws_1'),
        teamId: TeamId.of('team_1'),
        key: LineKey.of('lab'),
        name: LineName.of('Lab'),
        stations: [
          station('backlog', 0, [], 'backlog'),
          station('glossary', 1),
          station('fixes', 2, ['pull-request']),
          station('completed', 3, [], 'completed'),
        ],
        maintenance: MaintenancePolicy.withDefaults({ station: named }),
        version: 1,
      });

    expect(
      views.onTeam(recordNaming(null), 'platform', [], lab('glossary'))
        .warnings,
    ).toEqual([
      expect.objectContaining({
        path: 'lines/delivery',
        field: FieldPath.of(['maintenance', 'station']),
        severity: 'warning',
        reason: expect.stringContaining(
          'Maintenance tasks go to Glossary. Glossary cannot open a pull request itself.',
        ) as unknown,
      }),
    ]);
    expect(
      views.onTeam(recordNaming(null), 'platform', [], lab('fixes')).warnings,
    ).toEqual([]);
  });
});
