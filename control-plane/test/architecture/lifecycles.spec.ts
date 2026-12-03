import { describe, expect, it } from 'vitest';

import {
  foundLifecycles,
  lifecycleFiles,
  lifecycleMap,
  misplacedLifecycleFiles,
  writeLifecycleMap,
  writtenLifecycleMap,
} from './lifecycles';

describe('lifecycles', () => {
  it('keeps every lifecycle in its context domain lifecycles folder', () => {
    expect(misplacedLifecycleFiles()).toEqual([]);
  });

  it('exports one lifecycle from each lifecycle file', async () => {
    const found = await foundLifecycles();

    expect(
      lifecycleFiles().filter(
        (file) => found.filter((each) => file.endsWith(each.file)).length !== 1,
      ),
    ).toEqual([]);
  });

  it('names each lifecycle once', async () => {
    const names = (await foundLifecycles()).map(
      ({ lifecycle }) => lifecycle.name,
    );

    expect(names.filter((name, at) => names.indexOf(name) !== at)).toEqual([]);
  });

  // To write the map again after a lifecycle changes: SPOTLIGHT_WRITE_LIFECYCLES=1 npx vitest run --project unit test/architecture/lifecycles.spec.ts
  it('matches LIFECYCLES.md', async () => {
    const map = lifecycleMap(await foundLifecycles());

    // oxlint-disable-next-line node/no-process-env -- the one switch that writes the map
    if (process.env.SPOTLIGHT_WRITE_LIFECYCLES === '1') {
      writeLifecycleMap(map);
    }

    expect(writtenLifecycleMap()).toBe(map);
  });
});
