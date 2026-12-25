import { defineConfig } from 'vitest/config';

import base from './vitest.config';

const unit = base.test?.projects?.[0];

if (typeof unit !== 'object' || !('plugins' in unit)) {
  throw new Error(
    'The oracles run with the plugins and aliases of the unit project.',
  );
}

export default defineConfig({
  plugins: unit.plugins,
  resolve: unit.resolve,
  test: {
    environment: 'node',
    execArgv: unit.test?.execArgv,
    include: ['test/seams/**/*.oracle.test.mts'],
  },
});
