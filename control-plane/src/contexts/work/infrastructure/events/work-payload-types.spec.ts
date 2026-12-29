import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { EventCodec } from '@platform/events/event-codec';
import { PayloadTypes } from '@platform/events/payload-types';
import { SHARED_KERNEL_PAYLOAD_TYPES } from '@platform/events/shared-kernel-payload-types';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { TaskAnswered } from '@work/domain/events/task-answered.event';
import { TaskDeleted } from '@work/domain/events/task-deleted.event';
import { WORK_PAYLOAD_TYPES } from '@work/infrastructure/events/work-payload-types';
import { describe, expect, it } from 'vitest';

const FOLDERS = ['value-objects', 'events'];

const isModule = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

describe('WORK_PAYLOAD_TYPES', () => {
  it('lists every class that can travel in an event', async () => {
    const listed = new Set<unknown>(WORK_PAYLOAD_TYPES);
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

  it('decodes a TaskDeleted recorded before it said whether it was completed as one that was not', () => {
    const types = new PayloadTypes();
    types.register('shared-kernel', SHARED_KERNEL_PAYLOAD_TYPES);
    types.register('work', WORK_PAYLOAD_TYPES);
    const codec = new EventCodec(types);
    const encoded = codec.encode(
      new TaskDeleted(
        TaskId.of('task_1'),
        WorkspaceId.of('ws_1'),
        null,
        null,
        true,
      ),
    );
    const recorded =
      typeof encoded === 'object' && encoded !== null && !Array.isArray(encoded)
        ? Object.fromEntries(
            Object.entries(encoded).filter(([key]) => key !== 'completed'),
          )
        : encoded;
    const decoded = codec.decode(recorded);

    expect(decoded).toBeInstanceOf(TaskDeleted);
    expect(decoded instanceof TaskDeleted && decoded.completed).toBeFalsy();
  });

  it('decodes a TaskAnswered recorded before it had a cutoff as one that clears no call (R11-P2-96)', () => {
    const types = new PayloadTypes();
    types.register('shared-kernel', SHARED_KERNEL_PAYLOAD_TYPES);
    types.register('work', WORK_PAYLOAD_TYPES);
    const codec = new EventCodec(types);
    const encoded = codec.encode(
      new TaskAnswered(
        TaskId.of('task_1'),
        WorkspaceId.of('ws_1'),
        RunId.of('run_1'),
        null,
        new Date('2026-09-29T09:00:00.000Z'),
      ),
    );
    const recorded =
      typeof encoded === 'object' && encoded !== null && !Array.isArray(encoded)
        ? Object.fromEntries(
            Object.entries(encoded).filter(
              ([key]) => key !== 'unknownOutcomeCutoff',
            ),
          )
        : encoded;

    const decoded = codec.decode(recorded);

    expect(decoded).toBeInstanceOf(TaskAnswered);
    expect(
      decoded instanceof TaskAnswered && decoded.unknownOutcomeCutoff,
    ).toBeFalsy();
  });
});
