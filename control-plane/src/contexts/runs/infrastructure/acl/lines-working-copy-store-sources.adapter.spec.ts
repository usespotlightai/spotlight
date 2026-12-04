import type { LineView } from '@lines/application/contracts/line-view.contract';
import type { LinesPort } from '@lines/application/ports/lines.port';
import type { WorkingCopyStoresPort } from '@runners/application/ports/working-copy-stores.port';
import { LinesWorkingCopyStoreSources } from '@runs/infrastructure/acl/lines-working-copy-store-sources.adapter';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const IN_WORKSPACE = WorkingCopyRequirement.in(
  WorkingCopyStoreName.of('pando-us'),
);

const sources = (line: Partial<LineView> | null) =>
  new LinesWorkingCopyStoreSources(
    partial<LinesPort>({
      find: () =>
        Promise.resolve(
          line ? partial<LineView>({ workspaceId: 'ws_1', ...line }) : null,
        ),
    }),
    partial<WorkingCopyStoresPort>({
      ofWorkspace: (workspaceId) =>
        Promise.resolve(
          workspaceId.equals(WorkspaceId.of('ws_1'))
            ? IN_WORKSPACE
            : WorkingCopyRequirement.spotlight(),
        ),
    }),
  );

describe('LinesWorkingCopyStoreSources', () => {
  it('takes the store a line names', async () => {
    expect(
      await sources({ workingCopies: { store: 'pando-eu' } }).ofLine(
        LineId.of('line_1'),
      ),
    ).toEqual(WorkingCopyRequirement.in(WorkingCopyStoreName.of('pando-eu')));
  });

  it('takes the store of the line’s workspace when the line names none', async () => {
    expect(
      await sources({ workingCopies: null }).ofLine(LineId.of('line_1')),
    ).toEqual(IN_WORKSPACE);
  });

  it('knows no store for a line that is gone', async () => {
    expect(await sources(null).ofLine(LineId.of('line_1'))).toBeNull();
  });
});
