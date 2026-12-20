import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const ROOT = join(import.meta.dirname, '..');

/** @type {{ compilerOptions: { target: import('@swc/wasm').JscTarget, paths: Record<string, string[]> } }} */
const { compilerOptions } = JSON.parse(
  readFileSync(join(ROOT, 'tsconfig.json'), 'utf8'),
);

/**
 * @param {string} filename
 * @returns {import('@swc/wasm').Options}
 */
export const swcOptions = (filename) => ({
  filename,
  swcrc: false,
  configFile: false,
  sourceMaps: true,
  module: { type: 'commonjs' },
  jsc: {
    target: compilerOptions.target,
    parser: { syntax: 'typescript', decorators: true },
    transform: { legacyDecorator: true, decoratorMetadata: true },
    keepClassNames: true,
    baseUrl: ROOT,
    paths: compilerOptions.paths,
  },
});
