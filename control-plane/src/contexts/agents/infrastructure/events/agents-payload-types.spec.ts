import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { AGENTS_PAYLOAD_TYPES } from '@agents/infrastructure/events/agents-payload-types';
import { describe, expect, it } from 'vitest';

const isModule = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const FOLDERS = ['value-objects', 'events'];

describe('AGENTS_PAYLOAD_TYPES', () => {
  it('lists every class that can travel in an event', async () => {
    const listed = new Set<unknown>(AGENTS_PAYLOAD_TYPES);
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

        if (!isModule(loaded)) {
          continue;
        }

        for (const [name, value] of Object.entries(loaded)) {
          if (
            typeof value === 'function' &&
            /^class\s/.test(value.toString()) &&
            !listed.has(value)
          ) {
            missing.push(`${folder}/${file}: ${name}`);
          }
        }
      }
    }

    expect(missing).toEqual([]);
  });
});
