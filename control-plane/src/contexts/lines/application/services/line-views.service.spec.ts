import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import type { LineDefinition } from '@lines/application/contracts/line-definition.contract';
import type { KeptWorkingCopyStoresPort } from '@lines/application/ports/kept-working-copy-stores.port';
import type { LineRecord } from '@lines/application/ports/line-resources.port';
import { LineViews } from '@lines/application/services/line-views.service';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';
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
});
