import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { RecordHistoryCheckCommand } from '@maintenance/application/commands/record-history-check.command';
import { CORRECTION_SOURCES } from '@maintenance/domain/value-objects/correction-source';
import {
  CHECK_OUTCOMES,
  MAX_CHECKED_PATH,
  MAX_CHECKED_PATHS,
} from '@maintenance/domain/value-objects/history-check';
import { RunnerMaintenanceController } from '@maintenance/presentation/http/controllers/runner-maintenance.controller';
import { HistoryCheckRequestDto } from '@maintenance/presentation/http/dto/history-check.request.dto';
import type { CommandBus, QueryBus } from '@nestjs/cqrs';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

const SHARED = join(
  __dirname,
  '../../../../../../../data-plane/protocol/testdata/maintenance.json',
);

const nullable = z.string().nullable();

const SHARED_MAINTENANCE = z.strictObject({
  outcomes: z.array(z.string()),
  limits: z.strictObject({ paths: z.number(), pathLength: z.number() }),
  corrections: z.strictObject({
    patternId: z.string(),
    summary: z.string(),
    setups: z.record(z.string(), z.string()),
    corrections: z.array(
      z.strictObject({
        id: z.string(),
        source: z.enum(CORRECTION_SOURCES),
        text: nullable,
        repository: nullable,
        path: nullable,
        lines: z
          .strictObject({ start: z.number(), end: z.number() })
          .nullable(),
        before: nullable,
        after: nullable,
      }),
    ),
  }),
  check: z.strictObject({
    command: z.string(),
    results: z.array(
      z.strictObject({
        correctionId: z.string(),
        outcome: z.enum(CHECK_OUTCOMES),
        paths: z.array(z.string()),
        pathsOmitted: z.number(),
      }),
    ),
    commits: z.array(
      z.strictObject({ repository: z.string(), commit: z.string() }),
    ),
  }),
  tally: z.strictObject({
    caught: z.number(),
    missed: z.number(),
    tooWide: z.number(),
    notCheckable: z.number(),
  }),
});

const shared = () =>
  SHARED_MAINTENANCE.parse(JSON.parse(readFileSync(SHARED, 'utf8')));

const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

const controllerAnswering = (answer: unknown) => {
  const executed: unknown[] = [];
  const controller = new RunnerMaintenanceController(
    partial<CommandBus>({
      execute: async (command: unknown) => {
        executed.push(command);
        return answer;
      },
    }),
    partial<QueryBus>({ execute: async () => answer }),
  );

  return { controller, executed };
};

const requestProperties = (): string[] => {
  const listed: unknown = Reflect.getMetadata(
    'swagger/apiModelPropertiesArray',
    HistoryCheckRequestDto.prototype,
  );

  return Array.isArray(listed)
    ? listed.map((each) => String(each).replace(/^:/, '')).sort()
    : [];
};

describe('the maintenance protocol the runner speaks', () => {
  it('names the outcomes the runner reports', () => {
    expect(CHECK_OUTCOMES).toEqual(shared().outcomes);
  });

  it('accepts as many paths, each as long, as the runner reports at most', () => {
    expect({
      paths: MAX_CHECKED_PATHS,
      pathLength: MAX_CHECKED_PATH,
    }).toEqual(shared().limits);
  });

  it('answers the corrections in the shape the runner reads', async () => {
    const { corrections } = shared();
    const { controller } = controllerAnswering(corrections);

    expect(plain(await controller.corrections('run_1', 'runner_1'))).toEqual(
      corrections,
    );
  });

  it('reads the check the runner sends, and answers the tally it reads', async () => {
    const { check, tally } = shared();
    const { controller, executed } = controllerAnswering(tally);

    expect(requestProperties()).toEqual(Object.keys(check).sort());
    expect(plain(await controller.check('run_1', check, 'runner_1'))).toEqual(
      tally,
    );
    const [command] = executed;
    expect(command).toBeInstanceOf(RecordHistoryCheckCommand);
    expect(command).toMatchObject(check);
  });
});
