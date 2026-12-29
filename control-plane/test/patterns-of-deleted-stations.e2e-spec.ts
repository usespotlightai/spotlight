import {
  STATION_DELETION_GUARD,
  type StationDeletionGuardPort,
} from '@lines/application/ports/station-deletion-guard.port';
import {
  CORRECTION_GROUPER,
  type CorrectionGrouperPort,
} from '@maintenance/application/ports/correction-grouper.port';
import { GroupCorrections } from '@maintenance/application/services/group-corrections.service';
import { PatternFiling } from '@maintenance/application/services/pattern-filing.service';
import { RecordCorrections } from '@maintenance/application/services/record-corrections.service';
import { reported } from '@maintenance/domain/aggregates/grouping-spend.aggregate';
import { patternClassification } from '@maintenance/domain/value-objects/correction-classification.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { and, eq, inArray } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { policyAt } from './support/auto-searches';
import { eventually } from './support/eventually';
import * as schema from './support/schema';
import {
  anOriginal,
  app,
  BUILD,
  DELIVERY,
  db,
  openSearchFlow,
  type Original,
  POLISH,
  searchedAt,
  team,
  WITHIN,
} from './support/search-flow';

const IN_THE_CONFIG = 'You leave the RUNBOOK as it was.';
const IN_THE_CODE = 'You wrote your own date helper.';

// The grouper names each correction as the one mistake its words are about.
const grouper: CorrectionGrouperPort = {
  group: async (request) => ({
    status: 'grouped',
    classifications: new Map(
      request.corrections.map((each) => [
        each.id,
        each.text === IN_THE_CODE
          ? patternClassification({
              key: 'own-date-helper',
              summary: 'The agent writes its own date helper',
              type: 'codebase',
              concerns: 'change',
            })
          : patternClassification({
              key: 'stale-runbook',
              summary: 'The agent leaves the RUNBOOK as it was',
              type: 'station',
              concerns: 'change',
            }),
      ]),
    ),
    sameMistakes: [],
    charge: reported({ amount: 0.01, currency: 'USD' }),
  }),
  roundOf: () => null,
};

openSearchFlow((module) =>
  module.overrideProvider(CORRECTION_GROUPER).useValue(grouper),
);

// A person says it on each task, and the tasks are decided and grouped.
const said = async (
  tasks: readonly Original[],
  body: string,
): Promise<void> => {
  for (const { taskId } of tasks) {
    const position = await db.$count(
      schema.taskNote,
      eq(schema.taskNote.taskId, taskId),
    );

    await db.insert(schema.taskNote).values({
      taskId,
      position,
      station: 'Build',
      stationId: BUILD,
      body,
      at: new Date(),
      voice: 'person',
      authorId: team.owner.value,
      kind: 'message',
    });
    await app
      .get(RecordCorrections)
      .noted(TaskId.of(taskId), position, 'message');
    await app.get(RecordCorrections).decided(TaskId.of(taskId));
  }

  await eventually(async () => {
    await app.get(GroupCorrections).processDue();
    await app.get(GroupCorrections).idle();

    const waiting = await db.$count(
      schema.taskGrouping,
      and(
        inArray(
          schema.taskGrouping.taskId,
          tasks.map((each) => each.taskId),
        ),
        eq(schema.taskGrouping.pending, true),
      ),
    );

    return waiting === 0;
  }, WITHIN);
};

const patternNamed = async (key: string) => {
  const [found] = await db
    .select({
      state: schema.pattern.state,
      routeKind: schema.pattern.routeKind,
      routeTaskId: schema.pattern.routeTaskId,
      refusal: schema.pattern.searchRefusalReason,
    })
    .from(schema.pattern)
    .where(
      and(eq(schema.pattern.lineId, DELIVERY), eq(schema.pattern.key, key)),
    );

  return found;
};

// What a search costs starts with its row, its candidates and its runs.
const startedForSearches = async () => ({
  searches: await db.$count(
    schema.replaySearch,
    eq(schema.replaySearch.stationId, POLISH),
  ),
  budgets: await db.$count(
    schema.lineSearchBudget,
    eq(schema.lineSearchBudget.lineId, DELIVERY),
  ),
});

describe('a mistake people correct in the work of a deleted station', () => {
  it('has no search start at that station, and a task filed only when its cause is in the code', async () => {
    const tasks: Original[] = [];

    for (let made = 0; made < 6; made += 1) {
      tasks.push(await anOriginal(POLISH));
    }
    // As each run is stored when it is ordered.
    await db
      .update(schema.run)
      .set({ lineId: DELIVERY })
      .where(
        inArray(
          schema.run.id,
          tasks.map((each) => each.runId),
        ),
      );
    await policyAt(searchedAt(POLISH), { iterations: 1, ceiling: 60 });
    await db
      .update(schema.line)
      .set({
        maintenance: {
          enabled: true,
          station: 'build',
          maxOpen: 2,
          file: 'automatic',
          search: 'automatic',
        },
      })
      .where(eq(schema.line.id, DELIVERY));

    // Maintenance files tasks only where one can end in a pull request.
    await db
      .insert(schema.stationTool)
      .values({ stationId: BUILD, tool: 'pull-request', position: 0 });

    await app
      .get<StationDeletionGuardPort>(STATION_DELETION_GUARD)
      .release([StationId.of(POLISH)]);
    await db
      .delete(schema.stationRoute)
      .where(eq(schema.stationRoute.stationId, POLISH));
    await db.delete(schema.station).where(eq(schema.station.id, POLISH));
    // As a saved line has them: positions without a gap.
    await db
      .update(schema.station)
      .set({ position: 2 })
      .where(
        and(
          eq(schema.station.lineId, DELIVERY),
          eq(schema.station.key, 'ship'),
        ),
      );
    await db
      .update(schema.station)
      .set({ position: 3 })
      .where(
        and(
          eq(schema.station.lineId, DELIVERY),
          eq(schema.station.kind, 'completed'),
        ),
      );

    const before = await startedForSearches();

    await said(tasks.slice(0, 3), IN_THE_CONFIG);
    await said(tasks.slice(3), IN_THE_CODE);
    await app.get(PatternFiling).fillSlots(LineId.of(DELIVERY));

    expect(await patternNamed('stale-runbook')).toEqual({
      state: 'surfaced',
      routeKind: null,
      routeTaskId: null,
      refusal: 'The station is no longer on the line.',
    });
    expect(await startedForSearches()).toEqual(before);

    const inTheCode = await patternNamed('own-date-helper');

    expect(inTheCode).toMatchObject({ routeKind: 'task', refusal: null });
    expect(
      await db
        .select({ stationId: schema.task.stationId })
        .from(schema.task)
        .where(eq(schema.task.id, inTheCode.routeTaskId ?? '')),
    ).toEqual([{ stationId: BUILD }]);
  }, 120_000);
});
