import { randomUUID } from 'node:crypto';

import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  PATTERNS,
  type PatternRepository,
} from '@maintenance/domain/repositories/pattern.repository';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import {
  PATTERN_SIGNALS,
  type PatternSignalsPort,
} from '@replays/application/ports/pattern-signals.port';
import {
  STATION_SEARCH_REQUESTS,
  type StationSearchRequestsPort,
} from '@replays/application/ports/station-search-requests.port';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { activeSearchAt, policyAt } from './support/auto-searches';
import { bodyOf } from './support/body';
import * as schema from './support/schema';
import {
  anOriginal,
  app,
  BUILD,
  createSet,
  db,
  DELIVERY,
  type Original,
  openSearchFlow,
  owner,
  searchedAt,
  team,
  teamPath,
  tenTasks,
} from './support/search-flow';

const HOUR_MS = 60 * 60 * 1000;

// No run shows the pattern: these searches only need to start.
const signals: PatternSignalsPort = {
  scored: async (request) =>
    new Map(request.runs.map((each) => [each.runId, 'clear' as const])),
};

openSearchFlow((module) =>
  module.overrideProvider(PATTERN_SIGNALS).useValue(signals),
);

// Twenty tasks in the set, every one of them searched by an earlier search.
const exhaustedSet = async (): Promise<Original[]> => {
  const twenty = [...tenTasks];

  while (twenty.length < 20) {
    twenty.push(await anOriginal());
  }
  await createSet(twenty);
  await policyAt(searchedAt(), {
    iterations: 1,
    ceiling: 60,
    requestsPerDay: 20,
  });

  const updated = await db
    .update(schema.stationSearchSchedule)
    .set({ searchedTasks: twenty.map((each) => each.taskId) })
    .where(eq(schema.stationSearchSchedule.stationId, BUILD))
    .returning({ stationId: schema.stationSearchSchedule.stationId });

  expect(updated).toHaveLength(1);

  return twenty;
};

const stoppedAll = async (): Promise<void> => {
  const active = await activeSearchAt(searchedAt());

  if (active) {
    await owner().post(`${teamPath()}/searches/${active.id}/stop`).expect(204);
  }
};

describe('a station whose held-out tasks earlier searches all used (DOP-18)', () => {
  it('starts the station search of a pattern a person files by hand, holding out tasks searched before', async () => {
    const twenty = await exhaustedSet();
    await db
      .update(schema.line)
      .set({
        maintenance: {
          enabled: true,
          station: 'build',
          maxOpen: 2,
          file: 'ask',
          search: 'ask',
        },
      })
      .where(eq(schema.line.id, DELIVERY));

    const now = new Date();
    const examples = twenty.slice(0, 3);
    const pattern = Pattern.ofFinding({
      id: PatternId.of(randomUUID()),
      workspaceId: team.workspaceId,
      teamId: team.teamId,
      lineId: LineId.of(DELIVERY),
      now,
      surfaces: true,
      finding: UsageFinding.of({
        detector: 'failing-tool-call',
        stationId: StationId.of(BUILD),
        subject: JSON.stringify([
          'bash',
          null,
          `No such tool available: bash. ${randomUUID()}`,
        ]),
        proposal: 'Give the station the shell tool its runs call.',
        summary: 'Implementation runs fail bash on 3 tasks in 14 days',
        measure: { value: 3, threshold: 3, unit: 'tasks', currency: null },
        runs: 3,
        tasks: 3,
        from: new Date(now.getTime() - 30 * HOUR_MS),
        to: new Date(now.getTime() - HOUR_MS),
        agentFingerprint: null,
        facts: [{ label: 'Tool', value: 'bash' }],
        examples: examples.map((each) => ({
          runId: RunId.of(each.runId),
          taskId: TaskId.of(each.taskId),
          beganAt: new Date(now.getTime() - 2 * HOUR_MS),
          note: 'Failed, then 2 more steps',
          output: null,
          steps: [],
        })),
        namedTasks: [],
      }),
    });

    await app.get<PatternRepository>(PATTERNS).add(pattern);

    const filing = bodyOf<{ pattern: { route: { kind: string } | null } }>(
      await owner()
        .post(`${teamPath()}/maintenance/patterns/${pattern.id.value}/file`)
        .expect(200),
    );

    expect(filing.pattern.route?.kind).toBe('search');

    const started = await activeSearchAt(searchedAt());

    expect(started?.objective).toBe('pattern');
    expect(started?.split.heldOut.length).toBeGreaterThan(0);
    expect(
      started?.split.heldOut.some((entry) =>
        examples.some((each) => each.taskId === entry.taskId),
      ),
    ).toBe(false);

    await stoppedAll();
  }, 120_000);

  it('starts a canary-only search, which bounds its loss on control tasks and needs no fresh held-out tasks', async () => {
    const twenty = await exhaustedSet();
    const patternTasks = twenty.slice(0, 4);

    expect(
      await app
        .get<StationSearchRequestsPort>(STATION_SEARCH_REQUESTS)
        .request({
          workspaceId: team.workspaceId.value,
          teamId: team.teamId.value,
          lineId: DELIVERY,
          stationId: BUILD,
          requester: null,
          name: `unused-${randomUUID()}`,
          hypothesis: 'The tool checks is never called, so remove it.',
          pattern: {
            code: '{"mode":"unused-skill"}',
            shows: 'Implementation never calls the tool checks',
            gate: 'no',
            proof: 'canary',
            removesSkills: true,
            tasks: patternTasks.map((each) => each.taskId),
            runs: patternTasks.map((each) => ({
              runId: each.runId,
              taskId: each.taskId,
            })),
          },
        }),
    ).toEqual({ outcome: 'started' });

    await stoppedAll();
  }, 120_000);
});
