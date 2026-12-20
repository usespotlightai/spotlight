/// <reference types="node" />
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { transformSync } from '@swc/wasm';

import { swcOptions } from './swc-options.mjs';

const SOURCE_SUFFIXES = ['.ts', '/index.ts'];

/**
 * @param {string} specifier
 * @param {string | undefined} parentURL
 */
const sourceFileFor = (specifier, parentURL) => {
  if (!specifier.startsWith('.') || parentURL?.startsWith('file:') !== true) {
    return undefined;
  }

  const base = resolve(dirname(fileURLToPath(parentURL)), specifier);

  return SOURCE_SUFFIXES.map((suffix) => `${base}${suffix}`).find((path) =>
    existsSync(path),
  );
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    const source = sourceFileFor(specifier, context.parentURL);

    return source === undefined
      ? nextResolve(specifier, context)
      : { url: pathToFileURL(source).href, shortCircuit: true };
  },
  load(url, context, nextLoad) {
    if (!url.startsWith('file:') || !url.endsWith('.ts')) {
      return nextLoad(url, context);
    }

    const filename = fileURLToPath(url);

    return {
      format: 'commonjs',
      source: transformSync(readFileSync(filename, 'utf8'), {
        ...swcOptions(filename),
        sourceMaps: 'inline',
      }).code,
      shortCircuit: true,
    };
  },
});
