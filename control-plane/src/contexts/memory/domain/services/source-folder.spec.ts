import { createHash } from 'node:crypto';

import type { NamedMemoryFile } from '@memory/domain/aggregates/memory-set.aggregate';
import { matchesSourceFolder } from '@memory/domain/services/source-folder';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryFile } from '@memory/domain/value-objects/memory-file.vo';
import { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import { describe, expect, it } from 'vitest';

const named = (name: string, text: string): NamedMemoryFile => ({
  name: MemoryName.of(name),
  file: MemoryFile.of({
    content: text,
    digest: createHash('sha256').update(text).digest('hex'),
    body: MemoryBody.of(text.trim()),
    repository: null,
    paths: [],
  }),
});

const FILES = [
  named('queues', 'Queues drain oldest first.\n'),
  named('upload-retries', 'Uploads retry in the request.\n'),
];

const folder = (entries: Record<string, string | null>) =>
  new Map(Object.entries(entries));

describe('a source folder Spotlight can write memories to', () => {
  it('holds exactly the memory set’s files, as <name>.md, byte for byte', () => {
    expect(
      matchesSourceFolder(
        folder({
          'queues.md': 'Queues drain oldest first.\n',
          'upload-retries.md': 'Uploads retry in the request.\n',
        }),
        FILES,
      ),
    ).toBe(true);
  });

  it('is not one when a file differs, is missing, is extra, is not markdown or is not a regular file', () => {
    const folders: Record<string, string | null>[] = [
      {
        'queues.md': 'Queues drain newest first.\n',
        'upload-retries.md': 'Uploads retry in the request.\n',
      },
      { 'queues.md': 'Queues drain oldest first.\n' },
      {
        'queues.md': 'Queues drain oldest first.\n',
        'upload-retries.md': 'Uploads retry in the request.\n',
        'deploys.md': 'Deploys wait for green.\n',
      },
      {
        'queues.md': 'Queues drain oldest first.\n',
        'upload-retries.md': 'Uploads retry in the request.\n',
        '.gitkeep': '',
      },
      {
        'queues.md': null,
        'upload-retries.md': 'Uploads retry in the request.\n',
      },
    ];

    for (const entries of folders) {
      expect(matchesSourceFolder(folder(entries), FILES)).toBe(false);
    }
  });

  it('is not one when the repository cannot be read', () => {
    expect(matchesSourceFolder(null, FILES)).toBe(false);
  });

  it('is one for an empty set and an empty folder', () => {
    expect(matchesSourceFolder(folder({}), [])).toBe(true);
  });
});
