import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { EventCodec } from '@platform/events/event-codec';
import { PayloadTypes } from '@platform/events/payload-types';
import { SHARED_KERNEL_PAYLOAD_TYPES } from '@platform/events/shared-kernel-payload-types';
import { aPlatformPool } from '@runners/domain/aggregates/runner-pool.fake-spec';
import { RunnerPoolUpdated } from '@runners/domain/events/runner-pool-updated.event';
import { MaxRuns } from '@runners/domain/value-objects/max-runs.vo';
import { RUNNERS_PAYLOAD_TYPES } from '@runners/infrastructure/events/runners-payload-types';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { SECRET } from '@shared-kernel/domain/value-objects/secret';
import { describe, expect, it } from 'vitest';

const FOLDERS = ['value-objects', 'events'];

describe('RUNNERS_PAYLOAD_TYPES', () => {
  it('contains every class that can travel in an event', async () => {
    const registered = new Set<unknown>(RUNNERS_PAYLOAD_TYPES);
    const missing: string[] = [];

    for (const folder of FOLDERS) {
      const within = join(__dirname, '..', '..', 'domain', folder);

      if (!existsSync(within)) {
        continue;
      }

      for (const file of readdirSync(within).filter(
        (each) => each.endsWith('.ts') && !each.endsWith('.spec.ts'),
      )) {
        const loaded: unknown = await import(join(within, file));
        if (typeof loaded !== 'object' || loaded === null) {
          throw new Error(`expected ${file} to load as a module`);
        }

        const exported: [string, unknown][] = Object.entries(loaded);

        for (const [name, value] of exported) {
          if (
            typeof value === 'function' &&
            /^class\s/.test(value.toString()) &&
            !(SECRET in value.prototype) &&
            !registered.has(value)
          ) {
            missing.push(`${folder}/${file}: ${name}`);
          }
        }
      }
    }

    expect(missing).toEqual([]);
  });

  it('contains no secret, which must never travel in an event', () => {
    expect(
      RUNNERS_PAYLOAD_TYPES.filter((type) => SECRET in type.prototype).map(
        (type) => type.name,
      ),
    ).toEqual([]);
  });

  it('keeps apart a run limit that the operator removed and one that did not change, once an event is read back', () => {
    const types = new PayloadTypes();
    types.register('shared-kernel', SHARED_KERNEL_PAYLOAD_TYPES);
    types.register('runners', RUNNERS_PAYLOAD_TYPES);
    const codec = new EventCodec(types);
    const limited = aPlatformPool({ maxRuns: 5 });
    const by = ChangeActor.spotlight(limited.workspaceId);
    limited.pullEvents();
    const readBack = [
      { enabled: false },
      { maxRuns: null },
      { maxRuns: MaxRuns.of(2) },
    ]
      .flatMap((change) => limited.configure(change, by).pullEvents())
      .map((each) => codec.decode(codec.encode(each)))
      .flatMap((each) =>
        each instanceof RunnerPoolUpdated ? [each.change.recordedDetail] : [],
      );

    expect(readBack).toEqual([
      { mode: 'push', disabled: true },
      { mode: 'push', maxRuns: null },
      { mode: 'push', maxRuns: 2 },
    ]);
  });

  it('reads an event stored before it could say that the run limit changed', () => {
    const types = new PayloadTypes();
    types.register('shared-kernel', SHARED_KERNEL_PAYLOAD_TYPES);
    types.register('runners', RUNNERS_PAYLOAD_TYPES);
    const codec = new EventCodec(types);
    const pool = aPlatformPool();
    pool.pullEvents();
    const readBack = pool
      .configure({ enabled: false }, ChangeActor.spotlight(pool.workspaceId))
      .pullEvents()
      .map((each) => {
        const stored = JSON.stringify(codec.encode(each));
        expect(stored).toContain(',"limit":null');

        return codec.decode(JSON.parse(stored.replace(',"limit":null', '')));
      })
      .flatMap((each) =>
        each instanceof RunnerPoolUpdated ? [each.change.recordedDetail] : [],
      );

    expect(readBack).toEqual([{ mode: 'push', disabled: true }]);
  });
});
