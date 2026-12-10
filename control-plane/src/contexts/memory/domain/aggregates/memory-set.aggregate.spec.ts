import { createHash } from 'node:crypto';

import {
  MemorySet,
  type NamedMemoryFile,
} from '@memory/domain/aggregates/memory-set.aggregate';
import { InvalidMemorySetError } from '@memory/domain/exceptions/invalid-memory-set.error';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryFile } from '@memory/domain/value-objects/memory-file.vo';
import { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import type {
  LineLayout,
  PlaceKeys,
} from '@memory/domain/value-objects/memory-set-place.vo';
import { MemorySetSource } from '@memory/domain/value-objects/memory-set-source.vo';
import { ImmutableFieldError } from '@shared-kernel/domain/exceptions/immutable-field.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

const WORKSPACE = WorkspaceId.of('workspace_1');
const AT = new Date('2026-12-01T09:00:00.000Z');
const LINES: readonly LineLayout[] = [
  {
    id: LineId.of('line_1'),
    key: 'delivery',
    stations: [{ id: StationId.of('station_1'), key: 'implementation' }],
  },
];

const fileOf = (text: string): MemoryFile =>
  MemoryFile.of({
    content: `${text}\n`,
    digest: createHash('sha256').update(text).digest('hex'),
    body: MemoryBody.of(text),
    repository: null,
    paths: [],
  });

const named = (files: Record<string, string>): NamedMemoryFile[] =>
  Object.entries(files).map(([name, text]) => ({
    name: MemoryName.of(name),
    file: fileOf(text),
  }));

const revisions = () => {
  let next = 0;

  return () => {
    next += 1;
    return MemoryRevisionId.of(`revision_${next}`);
  };
};

const applying = (
  files: Record<string, string>,
  at: Date,
  next = revisions(),
) => ({
  source: null,
  files: named(files),
  writable: false,
  lines: LINES,
  revisions: next,
  at,
  by: ChangeActor.spotlight(WORKSPACE),
});

const created = (
  files: Record<string, string>,
  next = revisions(),
  keys: PlaceKeys = { line: null, station: null },
): MemorySet =>
  MemorySet.create({
    id: MemorySetId.of('set_1'),
    workspaceId: WORKSPACE,
    teamId: TeamId.of('team_1'),
    keys,
    ...applying(files, AT, next),
  });

const stored = (set: MemorySet): MemorySet =>
  MemorySet.rehydrate({
    id: set.id,
    workspaceId: set.workspaceId,
    teamId: set.teamId,
    place: set.place,
    source: set.source,
    writable: set.writable,
    memories: set.memories,
    appliedAt: set.appliedAt,
    version: 1,
  });

const NAME = fc.stringMatching(/^[a-z0-9][a-z0-9_-]{0,11}$/);
const TEXT = fc.constantFrom('one', 'two', 'three', 'four');
const FILES = fc.dictionary(NAME, TEXT, { maxKeys: 6 });

describe('a memory set', () => {
  it('stands one memory per file after every apply, and keeps the revision of each file left unchanged', () => {
    fc.assert(
      fc.property(
        fc.array(FILES, { minLength: 1, maxLength: 5 }),
        (applies) => {
          const next = revisions();
          const [first = {}, ...rest] = applies;
          let set = stored(created(first, next));
          let previous = first;

          for (const [at, files] of rest.entries()) {
            const before = set;
            set = stored(
              set.update({
                keys: { line: null, station: null },
                ...applying(
                  files,
                  new Date(AT.getTime() + (at + 1) * 1000),
                  next,
                ),
              }),
            );

            expect(set.memories.map((each) => each.name.value).sort()).toEqual(
              Object.keys(files).sort(),
            );

            for (const memory of set.memories) {
              const kept = before.standing(memory.name);
              const unchanged =
                previous[memory.name.value] === files[memory.name.value];

              expect(
                memory.revisionId.equals(
                  kept?.revisionId ?? MemoryRevisionId.of('none'),
                ),
              ).toBe(kept !== null && unchanged);
            }

            previous = files;
          }

          const ids = set.memories.map((each) => each.revisionId.value);

          expect(new Set(ids).size).toBe(ids.length);
        },
      ),
    );
  });

  it('never lets an apply stand earlier than the one before it', () => {
    const set = stored(created({ queues: 'one' }));
    const updated = set.update({
      keys: { line: null, station: null },
      ...applying({ queues: 'two' }, new Date(AT.getTime() - 60_000)),
    });

    expect(updated.appliedAt).toEqual(AT);
    expect(updated.memories[0]?.stoodFrom).toEqual(AT);
  });

  it('refuses two files of one name', () => {
    expect(() =>
      MemorySet.create({
        id: MemorySetId.of('set_1'),
        workspaceId: WORKSPACE,
        teamId: TeamId.of('team_1'),
        keys: { line: null, station: null },
        ...applying({}, AT),
        files: [...named({ queues: 'one' }), ...named({ queues: 'two' })],
      }),
    ).toThrow('has two files of the same name');
  });

  it('names a line and station that exist, and a station only on its line', () => {
    expect(
      created({}, revisions(), { line: 'delivery', station: 'implementation' })
        .place.stationId,
    ).toEqual(StationId.of('station_1'));
    expect(() =>
      created({}, revisions(), { line: 'support', station: null }),
    ).toThrow(InvalidMemorySetError);
    expect(() =>
      created({}, revisions(), { line: 'delivery', station: 'review' }),
    ).toThrow(InvalidMemorySetError);
    expect(() =>
      created({}, revisions(), { line: null, station: 'implementation' }),
    ).toThrow(InvalidMemorySetError);
  });

  it('keeps its line and station for life', () => {
    const set = stored(
      created({}, revisions(), { line: 'delivery', station: null }),
    );

    expect(() =>
      set.update({
        keys: { line: 'delivery', station: 'implementation' },
        ...applying({}, AT),
      }),
    ).toThrow(ImmutableFieldError);
  });

  it('stands nowhere once its line is gone, and says so', () => {
    const set = stored(
      created({}, revisions(), { line: 'delivery', station: null }),
    );

    expect(set.place.standsIn(LINES)).toBe(true);
    expect(set.place.standsIn([])).toBe(false);
  });

  it('is writable only with a folder to write to', () => {
    const set = MemorySet.create({
      id: MemorySetId.of('set_1'),
      workspaceId: WORKSPACE,
      teamId: TeamId.of('team_1'),
      keys: { line: null, station: null },
      ...applying({}, AT),
      writable: true,
    });
    const sourced = MemorySet.create({
      id: MemorySetId.of('set_1'),
      workspaceId: WORKSPACE,
      teamId: TeamId.of('team_1'),
      keys: { line: null, station: null },
      ...applying({}, AT),
      source: MemorySetSource.of({
        repository: 'acme/handbook',
        path: 'memory',
      }),
      writable: true,
    });

    expect(set.writable).toBe(false);
    expect(sourced.writable).toBe(true);
  });

  it('stands nothing once deleted, and takes no apply after', () => {
    const set = stored(created({ queues: 'one', retries: 'two' }));
    const deleted = set.delete(AT, ChangeActor.spotlight(WORKSPACE));

    expect(deleted.memories).toEqual([]);
    expect(deleted.isDeleted).toBe(true);
    expect(() =>
      deleted.update({
        keys: { line: null, station: null },
        ...applying({}, AT),
      }),
    ).toThrow('was changed after it was deleted');
  });

  it('brings in a new revision of every memory once its line is replaced under the same key, so earlier revisions keep where they applied', () => {
    const next = revisions();
    const set = stored(
      created({ queues: 'one' }, next, {
        line: 'delivery',
        station: null,
      }),
    );
    const before = firstOf(set.memories)?.revisionId;
    const replaced = set.update({
      keys: { line: 'delivery', station: null },
      ...applying({ queues: 'one' }, new Date(AT.getTime() + 60_000), next),
      lines: [{ id: LineId.of('line_2'), key: 'delivery', stations: [] }],
    });
    const kept = set.update({
      keys: { line: 'delivery', station: null },
      ...applying({ queues: 'one' }, new Date(AT.getTime() + 60_000), next),
    });

    expect(replaced.place.lineId?.value).toBe('line_2');
    expect(replaced.memories[0]?.revisionId).not.toEqual(before);
    expect(kept.memories[0]?.revisionId).toEqual(before);
  });
});
