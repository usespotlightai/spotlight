import type { LineView } from '@lines/application/contracts/line-view.contract';
import type { LinesPort } from '@lines/application/ports/lines.port';
import type { WorkingCopyStoresPort } from '@runners/application/ports/working-copy-stores.port';
import { LinesWarmLines } from '@runs/infrastructure/acl/lines-warm-lines.adapter';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';
import { describe, expect, it } from 'vitest';

const lineNaming = (
  id: string,
  workspaceId: string,
  store: string | null,
): LineView =>
  partial<LineView>({
    id,
    workspaceId,
    runners: [],
    image: null,
    warmSandboxes: 1,
    repositories: [],
    workingCopies: store === null ? null : { store },
  });

describe('LinesWarmLines', () => {
  it('keeps the warm sandboxes of a line that names no store in its workspace’s store, asking each workspace once', async () => {
    const asked: string[] = [];
    const warm = await new LinesWarmLines(
      partial<LinesPort>({
        keepingWarmSandboxes: async () => [
          lineNaming('line_1', 'ws_1', null),
          lineNaming('line_2', 'ws_1', null),
          lineNaming('line_3', 'ws_2', 'pando-eu'),
        ],
      }),
      partial<WorkingCopyStoresPort>({
        ofWorkspace: async (workspaceId) => {
          asked.push(workspaceId.value);

          return WorkingCopyRequirement.in(WorkingCopyStoreName.of('pando-us'));
        },
      }),
    ).keepingWarmSandboxes();

    expect(warm.map((each) => each.placement.workingCopies.toParts())).toEqual([
      { kind: 'store', store: 'pando-us' },
      { kind: 'store', store: 'pando-us' },
      { kind: 'store', store: 'pando-eu' },
    ]);
    expect(asked).toEqual(['ws_1']);
  });
});
