import { readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { BaseSequencer, type TestSpecification } from 'vitest/node';

import { parsedAs } from './body';

export interface KnownSeconds {
  readonly slowFiles: Readonly<Record<string, number>>;
  readonly anyOtherFile: number;
}

export const E2E_SECONDS = parsedAs<KnownSeconds>(
  readFileSync(join(__dirname, 'e2e-seconds.json'), 'utf8'),
);

/**
 * Deals the files out to the shards, the slowest first, each to the shard with
 * the least to do so far. Every machine works this out alone, so it takes
 * nothing but the paths and the known seconds. Wrong or missing seconds make
 * the shards less even, and never leave a file out.
 */
export const evenShards = (
  paths: readonly string[],
  count: number,
  known: KnownSeconds,
): readonly (readonly string[])[] => {
  const secondsOf = (path: string): number =>
    known.slowFiles[path] ?? known.anyOtherFile;
  const shards = Array.from({ length: count }, () => ({
    paths: [] as string[],
    seconds: 0,
  }));

  for (const path of [...paths]
    .sort()
    .sort((a, b) => secondsOf(b) - secondsOf(a))) {
    const least = shards.reduce((a, b) => (b.seconds < a.seconds ? b : a));

    least.paths.push(path);
    least.seconds += secondsOf(path);
  }

  return shards.map((shard) => shard.paths);
};

interface TestFile {
  readonly moduleId: string;
}

interface Sharding {
  readonly root: string;
  readonly shard?: { readonly index: number; readonly count: number };
}

// The path from the root of the control plane, which is the same on every machine.
const pathIn = (root: string, file: TestFile): string =>
  relative(root, file.moduleId).split(sep).join('/');

export const shardOf = <T extends TestFile>(
  files: T[],
  { root, shard }: Sharding,
): T[] => {
  if (!shard) {
    return files;
  }

  const paths = new Set(files.map((file) => pathIn(root, file)));
  const own = new Set(
    evenShards([...paths], shard.count, E2E_SECONDS)[shard.index - 1],
  );

  return files.filter((file) => own.has(pathIn(root, file)));
};

// Only a run with --shard differs from vitest's own split and order.
export class EvenShards extends BaseSequencer {
  override async shard(
    files: TestSpecification[],
  ): Promise<TestSpecification[]> {
    return shardOf(files, this.ctx.config);
  }

  // Vitest starts the largest files first, but a slow file can be a small one: started last, it would run on alone.
  override async sort(
    files: TestSpecification[],
  ): Promise<TestSpecification[]> {
    const sorted = await super.sort(files);
    const { root, shard } = this.ctx.config;

    if (!shard) {
      return sorted;
    }

    const secondsOf = (file: TestSpecification): number =>
      E2E_SECONDS.slowFiles[pathIn(root, file)] ?? 0;
    const projects = [...new Set(sorted.map((file) => file.project))];

    return projects.flatMap((project) =>
      sorted
        .filter((file) => file.project === project)
        .sort((a, b) => secondsOf(b) - secondsOf(a)),
    );
  }
}
