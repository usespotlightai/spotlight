import { randomUUID } from 'node:crypto';

import {
  RUN_TRAILS,
  type RunTrailsPort,
} from '@maintenance/application/ports/run-trails.port';
import { toolFailureKeyOf } from '@maintenance/domain/aggregates/run-digest.aggregate';
import { signalCodeOf } from '@maintenance/domain/services/pattern-signal';
import { runDigestOf } from '@maintenance/domain/services/run-digests';
import { DIGEST_SHAPE } from '@maintenance/domain/value-objects/digest-shape';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { SystemClock } from '@platform/time/system-clock';
import {
  PATTERN_SIGNALS,
  type PatternSignalsPort,
} from '@replays/application/ports/pattern-signals.port';
import { RunAttempt } from '@runs/domain/value-objects/run-attempt.vo';
import { DrizzleRunJournal } from '@runs/infrastructure/persistence/drizzle/ledgers/run-journal.ledger';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp } from './support/app';
import { insertRuns } from './support/ended-runs';
import {
  connected,
  entryOf,
  type HarnessEvent,
  toolChanged,
} from './support/harness-events';
import { measuredUsageRow } from './support/run-usages';
import { outcomeOf, requestedByTask } from './support/runs';
import * as schema from './support/schema';

const MISSING =
  '<tool_use_error>Error: No such tool available: bash. Tool names are case-sensitive: call Bash instead.</tool_use_error>';

const calling = (name: string, failed: boolean): HarnessEvent[] => [
  toolChanged({
    id: 'c1',
    name,
    kind: 'execute',
    title: 'ls',
    status: failed ? 'failed' : 'completed',
    input: { command: 'ls' },
  }),
  {
    type: 'tool.output',
    data: { id: 'c1', text: failed ? MISSING : 'README.md', replace: true },
  },
];

let app: INestApplication;
let db: DrizzleDatabase;
let journal: DrizzleRunJournal;

const workspaceId = `ws_${randomUUID()}`;
const teamId = `team_${randomUUID()}`;

const ran = async (
  events: readonly HarnessEvent[],
  context: {
    readonly tokens: number | null;
    readonly window: number | null;
    readonly overflowed?: boolean;
  } | null = null,
): Promise<string> => {
  const runId = `run_${randomUUID()}`;
  const beganAt = new Date();

  await insertRuns(db, {
    ...requestedByTask(`task_${runId}`, { teamId }),
    id: runId,
    workspaceId,
    harness: 'dev',
    state: 'completed',
    ...outcomeOf('completed'),
    attempt: 1,
    suspendedAttempts: [],
    spec: {
      command: { executable: 'sh', args: [] },
      briefing: 'do the thing',
      handover: { options: [], noteLimit: 0 },
      resume: {},
    },
    createdAt: beganAt,
    queuedAt: beganAt,
    startedAt: beganAt,
    firstStartedAt: beganAt,
    endedAt: beganAt,
  });
  await journal.append(
    RunAttempt.of(RunId.of(runId), 1),
    [connected(), ...events].map((each, seq) =>
      entryOf(seq + 1, new Date(beganAt.getTime() + seq), each),
    ),
  );
  await db.insert(schema.runUsage).values(
    measuredUsageRow({
      runId,
      attempt: 1,
      steps: events.length,
      ...(context
        ? {
            contextTokens: context.tokens,
            contextWindow: context.window,
            contextOverflowed: context.overflowed ?? false,
          }
        : {}),
    }),
  );

  return runId;
};

const failureKeyOf = async (runId: string): Promise<string> => {
  const read = await app
    .get<RunTrailsPort>(RUN_TRAILS)
    .trailOf(RunId.of(runId), 1);
  const [failure] = runDigestOf(
    {
      runId: RunId.of(runId),
      attempt: 1,
      workspaceId: WorkspaceId.of(workspaceId),
      teamId: TeamId.of(teamId),
      taskId: TaskId.of('task_any'),
      recordedAt: new Date(),
      trail: read.kind === 'read' ? read.trail : null,
    },
    { digestedAt: new Date(), shape: DIGEST_SHAPE },
  ).failures;

  return toolFailureKeyOf(failure);
};

beforeAll(async () => {
  app = await openApp();
  db = app.get(DRIZZLE);
  journal = new DrizzleRunJournal(new DrizzleContext(db), new SystemClock());
});

afterAll(async () => {
  await app.close();
});

describe('pattern signals read by the replays', () => {
  it('scores any run on a failing tool call from its journal, and leaves a run without one unread', async () => {
    const failing = await ran(calling('bash', true));
    const clean = await ran(calling('Bash', false));
    const signals = app.get<PatternSignalsPort>(PATTERN_SIGNALS);

    const scored = await signals.scored({
      workspaceId,
      teamId,
      code: signalCodeOf({
        mode: 'failing-tool-call',
        failure: await failureKeyOf(failing),
      }),
      runs: [failing, clean, `run_${randomUUID()}`].map((runId) => ({
        runId,
        taskId: `task_${runId}`,
      })),
    });

    expect([...scored.values()]).toEqual(['shown', 'clear', 'unread']);
  });

  it('scores context pressure from what the run measured, counting an overflowed run as full', async () => {
    const full = await ran([], { tokens: 150_000, window: 200_000 });
    const light = await ran([], { tokens: 20_000, window: 200_000 });
    const overflowed = await ran([], {
      tokens: 20_000,
      window: 200_000,
      overflowed: true,
    });

    const scored = await app.get<PatternSignalsPort>(PATTERN_SIGNALS).scored({
      workspaceId,
      teamId,
      code: signalCodeOf({ mode: 'context-pressure', share: 0.6 }),
      runs: [full, light, overflowed].map((runId) => ({
        runId,
        taskId: `task_${runId}`,
      })),
    });

    expect([...scored.values()]).toEqual(['shown', 'clear', 'shown']);
  });
});
