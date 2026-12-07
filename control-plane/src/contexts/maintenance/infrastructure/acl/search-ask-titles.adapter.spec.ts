import { aSurfacedPattern } from '@maintenance/domain/aggregates/pattern.fake-spec';
import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { searchAskNameOf } from '@maintenance/infrastructure/acl/search-ask-name';
import { SearchAskTitles } from '@maintenance/infrastructure/acl/search-ask-titles.adapter';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const AT = new Date('2026-12-01T00:00:00Z');
const PATTERN = aSurfacedPattern('9f1c2a3b-4d5e-6f70-8192-a3b4c5d6e7f8', AT);

const titles = new SearchAskTitles({
  find: async (id: PatternId) => (id.equals(PATTERN.id) ? PATTERN : null),
});

describe('SearchAskTitles', () => {
  it('titles a pattern’s ask by the pattern’s summary (R10-6)', async () => {
    const name = searchAskNameOf(PATTERN.id);

    expect(await titles.of(WorkspaceId.of('ws_1'), [name])).toEqual(
      new Map([[name, 'Agents forget the null check on optional settings']]),
    );
  });

  it('leaves out a name a person chose, a pattern it cannot find, and one of another workspace', async () => {
    const name = searchAskNameOf(PATTERN.id);

    expect(
      await titles.of(WorkspaceId.of('ws_1'), [
        'in-order',
        'pattern-00000000-0000-4000-8000-000000000000',
      ]),
    ).toEqual(new Map());
    expect(await titles.of(WorkspaceId.of('ws_2'), [name])).toEqual(new Map());
  });
});
