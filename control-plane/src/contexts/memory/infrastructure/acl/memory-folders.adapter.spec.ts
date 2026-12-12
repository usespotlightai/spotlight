import { createHash } from 'node:crypto';

import { RepositoryUnreachableError } from '@github/application/errors/repository-unreachable.error';
import type { RepositoryContentsPort } from '@github/application/ports/repository-contents.port';
import { matchesSourceFolder } from '@memory/domain/services/source-folder';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryFile } from '@memory/domain/value-objects/memory-file.vo';
import { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import { MemorySetSource } from '@memory/domain/value-objects/memory-set-source.vo';
import { MemoryFolders } from '@memory/infrastructure/acl/memory-folders.adapter';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const WORKSPACE = WorkspaceId.of('workspace_1');
const SOURCE = MemorySetSource.of({
  repository: 'acme/handbook',
  path: 'memory/core',
});
const QUEUES = 'Queues drain oldest first.\n';

const folders = (contents: Partial<RepositoryContentsPort>) =>
  new MemoryFolders(
    partial<RepositoryContentsPort>({
      headOf: async () => ({ commit: 'commit_1', defaultBranch: 'main' }),
      ...contents,
    }),
  );

describe('the source folders of memory sets, read from GitHub', () => {
  it('maps each file right inside the folder at the head of the default branch by its file name', async () => {
    const asked: string[] = [];
    const read = await folders({
      filesIn: async (_workspace, repository, directory, ref) => {
        asked.push(`${repository.value} ${directory} ${ref}`);
        return [
          { name: 'queues.md', content: QUEUES },
          { name: 'linked.md', content: null },
        ];
      },
    }).filesIn(WORKSPACE, SOURCE);

    expect(asked).toEqual(['acme/handbook memory/core commit_1']);
    expect(read).toEqual(
      new Map([
        ['queues.md', QUEUES],
        ['linked.md', null],
      ]),
    );
  });

  it('reads a folder that holds exactly the set’s files as one Spotlight can write to', async () => {
    const read = await folders({
      filesIn: async () => [{ name: 'queues.md', content: QUEUES }],
    }).filesIn(WORKSPACE, SOURCE);

    expect(
      matchesSourceFolder(read, [
        {
          name: MemoryName.of('queues'),
          file: MemoryFile.of({
            content: QUEUES,
            digest: createHash('sha256').update(QUEUES).digest('hex'),
            body: MemoryBody.of(QUEUES.trim()),
            repository: null,
            paths: [],
          }),
        },
      ]),
    ).toBe(true);
  });

  it('answers null for a repository it cannot read', async () => {
    expect(
      await folders({
        headOf: async () => {
          throw new RepositoryUnreachableError('acme/handbook');
        },
      }).filesIn(WORKSPACE, SOURCE),
    ).toBeNull();
  });
});
