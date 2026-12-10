import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryFile } from '@memory/domain/value-objects/memory-file.vo';
import { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import { PlannedMemories } from '@memory/domain/value-objects/planned-memories.vo';
import { StandingMemory } from '@memory/domain/value-objects/standing-memory.vo';
import { itemAt } from '@shared-kernel/domain/item-at';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const TEAM = TeamId.of('team_1');
const WORKSPACE = WorkspaceId.of('workspace_1');
const DELIVERY = LineId.of('line_1');
const BUILD = StationId.of('station_1');
const APPLIED = new Date('2026-12-01T00:00:00Z');
const RUN_STARTED = new Date('2026-12-05T00:00:00Z');

const fileOf = (body: string) =>
  MemoryFile.of({
    content: `${body}\n`,
    digest: body.length.toString(16).padStart(64, '0'),
    body: MemoryBody.of(body),
    repository: null,
    paths: [],
  });

const standing = (
  key: string,
  at: { lineId?: LineId; stationId?: StationId } = {},
) =>
  StandingMemory.of({
    revisionId: MemoryRevisionId.of(`revision-${key}`),
    workspaceId: WORKSPACE,
    setId: MemorySetId.of('set_1'),
    key: MemoryKey.parse(key),
    scope: MemoryScope.of({ teamId: TEAM, ...at }),
    body: MemoryBody.of(`Remember ${key}.`),
    content: `Remember ${key}.\n`,
    digest: 'a'.repeat(64),
    stoodFrom: APPLIED,
    stoodUntil: null,
  });

const TEAM_MEMORY = standing('style');
const LINE_MEMORY = standing('delivery/retries', { lineId: DELIVERY });
const STATION_MEMORY = standing('delivery/build/tests', {
  lineId: DELIVERY,
  stationId: BUILD,
});

const planned = (scopes: Parameters<typeof PlannedMemories.of>[0]['scopes']) =>
  PlannedMemories.of({
    teamId: TEAM,
    workspaceId: WORKSPACE,
    standingFrom: RUN_STARTED,
    scopes,
  });

const keysOf = (memories: readonly StandingMemory[]) =>
  memories.map((each) => each.key.value);

describe('PlannedMemories', () => {
  it('replaces every memory of a planned scope with its planned files, and keeps the other scopes as they stand', () => {
    const plan = planned([
      {
        line: 'delivery',
        station: null,
        files: [
          { name: MemoryName.of('uploads'), file: fileOf('Uploads retry.') },
        ],
        at: { lineId: DELIVERY, stationId: null },
      },
    ]);

    const memories = plan.over([TEAM_MEMORY, LINE_MEMORY, STATION_MEMORY]);

    expect(keysOf(memories)).toEqual([
      'style',
      'delivery/build/tests',
      'delivery/uploads',
    ]);
    expect(itemAt(memories, 2)).toMatchObject({
      content: 'Uploads retry.\n',
      stoodFrom: RUN_STARTED,
    });
    expect(itemAt(memories, 2)?.scope.lineId).toEqual(DELIVERY);
  });

  it('leaves a removed scope with no memories', () => {
    const plan = planned([
      { line: null, station: null, files: null, at: null },
    ]);

    expect(keysOf(plan.over([TEAM_MEMORY, LINE_MEMORY]))).toEqual([
      'delivery/retries',
    ]);
    expect(plan.isEmpty).toBe(false);
  });

  it('stands as of the run it briefs, so a run that reads the past still gets it', () => {
    const plan = planned([
      {
        line: null,
        station: null,
        files: [{ name: MemoryName.of('style'), file: fileOf('Short names.') }],
        at: { lineId: null, stationId: null },
      },
    ]);

    expect(plan.memories.every((each) => each.standsAt(RUN_STARTED))).toBe(
      true,
    );
    expect(plan.withKeys([MemoryKey.parse('style')])).toHaveLength(1);
  });

  it('applies nowhere when the team has no such line yet, while still emptying its scope', () => {
    const plan = planned([
      {
        line: 'billing',
        station: null,
        files: [
          { name: MemoryName.of('ledger'), file: fileOf('Ledger first.') },
        ],
        at: null,
      },
    ]);

    expect(plan.memories).toEqual([]);
    expect(plan.replaces(MemoryKey.parse('billing/ledger'))).toBe(true);
  });

  it('is none when the plan changes no memory set', () => {
    expect(PlannedMemories.none().isEmpty).toBe(true);
    expect(PlannedMemories.none().over([TEAM_MEMORY])).toEqual([TEAM_MEMORY]);
  });
});
