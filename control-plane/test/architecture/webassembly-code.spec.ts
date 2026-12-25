import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import oracles from '../../vitest.oracles.config';

// Why, and until when: .docker/control-plane/Dockerfile.
const FLAG = '--no-wasm-code-gc';

const ROOT = join(__dirname, '../../..');

it.each([
  ['.docker/control-plane/Dockerfile', `CMD ["node", "${FLAG}", "dist/main"]`],
  ['control-plane/package.json', `"start:prod": "node ${FLAG} dist/main"`],
])(
  'starts the control plane so that V8 keeps WebAssembly code in %s',
  (file, start) => {
    expect(readFileSync(join(ROOT, file), 'utf8')).toContain(start);
  },
);

// A Node that does not know the flag refuses to start, and no test runs.
it('runs the tests and the oracles the same way', () => {
  expect(process.execArgv).toContain(FLAG);
  expect(oracles.test?.execArgv).toContain(FLAG);
});
