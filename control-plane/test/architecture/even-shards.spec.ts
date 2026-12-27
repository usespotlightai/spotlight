import { globSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  E2E_SECONDS,
  evenShards,
  type KnownSeconds,
  shardOf,
} from '../support/even-shards';

const ROOT = join(__dirname, '../..');

const e2eFiles = globSync('test/**/*.e2e-spec.{ts,mts}', { cwd: ROOT }).sort();

const known = (slowFiles: KnownSeconds['slowFiles']): KnownSeconds => ({
  slowFiles,
  anyOtherFile: 4,
});

const files = e2eFiles.map((file) => ({ moduleId: join(ROOT, file) }));

const idsOf = (some: typeof files): string[] =>
  some.map((file) => file.moduleId).sort();

describe('the shards of the database tests', () => {
  it.each([1, 2, 3, 4, 7])(
    'run every file on exactly one of %i machines',
    (count) => {
      const parts = Array.from({ length: count }, (_, at) =>
        // Each machine may list the files in an order of its own.
        shardOf(at % 2 === 0 ? files : [...files].reverse(), {
          root: ROOT,
          shard: { index: at + 1, count },
        }),
      );

      expect(files.length).toBeGreaterThan(0);
      expect(idsOf(parts.flat())).toEqual(idsOf(files));
    },
  );

  it.each<[string, KnownSeconds]>([
    ['no known times', known({})],
    ['times of files that are gone', known({ 'test/gone.e2e-spec.ts': 900 })],
    [
      'the same time for all',
      known(Object.fromEntries(e2eFiles.map((file) => [file, 10]))),
    ],
    [
      'times of nothing',
      {
        slowFiles: Object.fromEntries(e2eFiles.map((file) => [file, 0])),
        anyOtherFile: 0,
      },
    ],
    [
      'times that cannot be',
      known({ [e2eFiles[0] ?? '']: -900, [e2eFiles[1] ?? '']: 1e9 }),
    ],
  ])('leave no file out with %s', (_name, seconds) => {
    expect(evenShards(e2eFiles, 4, seconds).flat().sort()).toEqual(e2eFiles);
  });

  it('are the same whatever order the files come in', () => {
    expect(evenShards([...e2eFiles].reverse(), 4, E2E_SECONDS)).toEqual(
      evenShards(e2eFiles, 4, E2E_SECONDS),
    );
  });

  it('give the slowest files a machine each before any gets a second', () => {
    expect(
      evenShards(['a', 'b', 'c', 'd', 'e'], 2, known({ d: 9, e: 8 })),
    ).toEqual([
      ['d', 'b'],
      ['e', 'a', 'c'],
    ]);
  });

  it('know times only of files that exist', () => {
    expect(e2eFiles).toEqual(
      expect.arrayContaining(Object.keys(E2E_SECONDS.slowFiles)),
    );
  });

  it('leave a run without shards as it is', () => {
    expect(shardOf(files, { root: ROOT })).toBe(files);
  });
});
