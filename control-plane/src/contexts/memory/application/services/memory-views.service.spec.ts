import { createHash } from 'node:crypto';

import type { MemoryUsesPort } from '@memory/application/ports/memory-uses.port';
import { MemoryViews } from '@memory/application/services/memory-views.service';
import { MemorySet } from '@memory/domain/aggregates/memory-set.aggregate';
import type { MemorySetRepository } from '@memory/domain/repositories/memory-set.repository';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryFile } from '@memory/domain/value-objects/memory-file.vo';
import { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import { MemorySetSource } from '@memory/domain/value-objects/memory-set-source.vo';
import { StandingMemory } from '@memory/domain/value-objects/standing-memory.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const WORKSPACE = WorkspaceId.of('workspace_1');
const TEAM = TeamId.of('team_1');
const AT = new Date('2026-12-01T09:00:00.000Z');

const setOf = (
  id: string,
  source: MemorySetSource | null,
  writable: boolean,
): MemorySet =>
  MemorySet.create({
    id: MemorySetId.of(id),
    workspaceId: WORKSPACE,
    teamId: TEAM,
    keys: { line: null, station: null },
    source,
    writable,
    files: [
      {
        name: MemoryName.of('upload-retries'),
        file: MemoryFile.of({
          content: 'Retry uploads.\n',
          digest: createHash('sha256').update('Retry uploads.').digest('hex'),
          body: MemoryBody.of('Retry uploads.'),
          repository: null,
          paths: [],
        }),
      },
    ],
    lines: [],
    revisions: () => MemoryRevisionId.of(`revision_${id}`),
    at: AT,
    by: ChangeActor.spotlight(WORKSPACE),
  });

const memoryOf = (setId: string, stoodUntil: Date | null = null) =>
  StandingMemory.of({
    revisionId: MemoryRevisionId.of(`revision_${setId}`),
    workspaceId: WORKSPACE,
    setId: MemorySetId.of(setId),
    key: MemoryKey.parse('upload-retries'),
    scope: MemoryScope.of({ teamId: TEAM }),
    body: MemoryBody.of('Retry uploads.'),
    content: 'Retry uploads.\n',
    digest: 'a'.repeat(64),
    stoodFrom: AT,
    stoodUntil,
  });

const viewsOf = (sets: readonly MemorySet[]) =>
  new MemoryViews(
    partial<MemoryUsesPort>({ runsUsing: async () => new Map() }),
    partial<MemorySetRepository>({
      withIds: async (ids) =>
        sets.filter((each) => ids.some((id) => id.equals(each.id))),
    }),
  );

const HANDBOOK = MemorySetSource.of({
  repository: 'acme/handbook',
  path: 'memory/core',
});

describe('a memory as the web shows it', () => {
  it('names its file in the source folder of its set, and whether Spotlight can propose changes there', async () => {
    const [writable, readOnly] = await viewsOf([
      setOf('set_writable', HANDBOOK, true),
      setOf('set_read_only', HANDBOOK, false),
    ]).of([memoryOf('set_writable'), memoryOf('set_read_only')]);

    expect(writable).toMatchObject({
      file: {
        repository: 'acme/handbook',
        path: 'memory/core/upload-retries.md',
      },
      writable: true,
    });
    expect(readOnly).toMatchObject({
      file: {
        repository: 'acme/handbook',
        path: 'memory/core/upload-retries.md',
      },
      writable: false,
    });
  });

  it('has no file when its set sends it from no folder, when its set is gone, or once it no longer stands', async () => {
    const views = await viewsOf([
      setOf('set_unsourced', null, false),
      setOf('set_writable', HANDBOOK, true),
    ]).of([
      memoryOf('set_unsourced'),
      memoryOf('set_gone'),
      memoryOf('set_writable', new Date('2026-12-02T09:00:00.000Z')),
    ]);

    expect(views.map(({ file, writable }) => ({ file, writable }))).toEqual([
      { file: null, writable: false },
      { file: null, writable: false },
      { file: null, writable: false },
    ]);
  });
});
