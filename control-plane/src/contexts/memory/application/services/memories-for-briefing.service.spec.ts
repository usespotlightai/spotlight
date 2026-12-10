import type { MemoryRelevancePort } from '@memory/application/ports/memory-relevance.port';
import type { MemoryUsesPort } from '@memory/application/ports/memory-uses.port';
import type { StandingMemoriesPort } from '@memory/application/ports/standing-memories.port';
import { ApplicableMemories } from '@memory/application/services/applicable-memories.service';
import { MemoriesForBriefing } from '@memory/application/services/memories-for-briefing.service';
import { PlannedMemoryReader } from '@memory/application/services/planned-memory-reader.service';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import { StandingMemory } from '@memory/domain/value-objects/standing-memory.vo';
import { MemorySetCompiler } from '@memory/infrastructure/compilers/memory-set.compile';
import { Sha256ContentHash } from '@platform/hashing/sha256-content-hash';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { PlannedMemorySet } from '@work/application/ports/station-memories.port';
import { describe, expect, it } from 'vitest';

const TEAM = TeamId.of('team_1');
const WORKSPACE = WorkspaceId.of('workspace_1');
const DELIVERY = LineId.of('line_1');
const BUILD = StationId.of('station_1');
const STARTED = new Date('2026-12-05T00:00:00Z');

const standing = (key: string, lineId: LineId | null = null) =>
  StandingMemory.of({
    revisionId: MemoryRevisionId.of(`revision-${key}`),
    workspaceId: WORKSPACE,
    setId: MemorySetId.of('set_1'),
    key: MemoryKey.parse(key),
    scope: MemoryScope.of({ teamId: TEAM, lineId }),
    body: MemoryBody.of(`Remember ${key}.`),
    content: `Remember ${key}.\n`,
    digest: 'a'.repeat(64),
    stoodFrom: new Date('2026-12-01T00:00:00Z'),
    stoodUntil: null,
  });

const STYLE = standing('style');
const RETRIES = standing('delivery/retries', DELIVERY);

const briefingWith = (planned: readonly PlannedMemorySet[] | null) => {
  const store = partial<StandingMemoriesPort>({
    ofTeam: async () => [STYLE, RETRIES],
    withRevisions: async (ids) =>
      [STYLE, RETRIES].filter((each) =>
        ids.some((id) => id.equals(each.revisionId)),
      ),
  });
  const relevance = partial<MemoryRelevancePort>({
    rankTexts: async (texts) => texts.map(() => 0.5),
  });
  const reader = new PlannedMemoryReader(
    new MemorySetCompiler(new Sha256ContentHash()),
    {
      ofTeam: async () => [
        {
          id: DELIVERY,
          key: 'delivery',
          name: 'Delivery',
          stations: [{ id: BUILD, key: 'build', name: 'Build' }],
          repositories: [],
        },
      ],
    },
    { now: () => STARTED, sleep: async () => {} },
  );

  return new MemoriesForBriefing(
    new ApplicableMemories(store, relevance),
    relevance,
    partial<MemoryUsesPort>({}),
    store,
    reader,
  ).again(
    {
      teamId: TEAM,
      lineId: DELIVERY.value,
      stationId: BUILD.value,
      repositories: [],
    },
    {
      briefed: [
        { id: STYLE.revisionId.value, key: 'style' },
        { id: RETRIES.revisionId.value, key: 'delivery/retries' },
      ],
      omitted: [],
    },
    STARTED,
    planned && {
      workspaceId: WORKSPACE,
      about: 'Make uploads retry',
      touched: async () => [],
      memories: planned,
    },
  );
};

describe('MemoriesForBriefing, briefing a trial again', () => {
  it('briefs what the original was briefed with when the plan changes no memory set', async () => {
    expect((await briefingWith(null)).briefed.map((each) => each.key)).toEqual([
      'style',
      'delivery/retries',
    ]);
  });

  it('swaps the memories of a planned scope for its planned files, keeping the rest as briefed', async () => {
    const briefed = (
      await briefingWith([
        {
          line: 'delivery',
          station: null,
          files: { uploads: 'Uploads retry three times.\n' },
        },
      ])
    ).briefed;

    expect(briefed.map((each) => [each.key, each.body])).toEqual([
      ['style', 'Remember style.'],
      ['delivery/uploads', 'Uploads retry three times.'],
    ]);
  });

  it('briefs nothing of a scope the plan removes', async () => {
    expect(
      (
        await briefingWith([{ line: null, station: null, files: null }])
      ).briefed.map((each) => each.key),
    ).toEqual(['delivery/retries']);
  });
});
