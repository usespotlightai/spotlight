import {
  copyFile,
  mkdir,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';

import { transform } from '@swc/wasm';

import { ROOT, swcOptions } from './swc-options.mjs';

const SOURCE = join(ROOT, 'src');
const OUT = join(ROOT, 'dist');

/** @param {string} path */
const isSpec = (path) => path.endsWith('spec.ts');

/** @param {string} folder */
const filesIn = async (folder) =>
  (await readdir(folder, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));

/** @param {string} path */
const build = async (path) => {
  const target = join(OUT, relative(SOURCE, path));
  await mkdir(dirname(target), { recursive: true });

  if (!path.endsWith('.ts')) {
    await copyFile(path, target);
    return;
  }

  const output = target.replace(/\.ts$/, '.js');
  const { code, map } = await transform(await readFile(path, 'utf8'), {
    ...swcOptions(path),
    sourceFileName: relative(dirname(output), path),
  });
  await writeFile(
    output,
    `${code}\n//# sourceMappingURL=${basename(output)}.map\n`,
  );
  await writeFile(`${output}.map`, map);
};

await rm(OUT, { recursive: true, force: true });
await Promise.all(
  (await filesIn(SOURCE)).filter((path) => !isSpec(path)).map(build),
);
