import { randomUUID } from 'node:crypto';

import { RunRecord } from '@insights/domain/aggregates/run-record.aggregate';
import { PersonAction } from '@insights/domain/value-objects/person-action.vo';
import { RunAgentConfig } from '@insights/domain/value-objects/run-agent-config.vo';
import { RunEnd } from '@insights/domain/value-objects/run-end.vo';
import { RunLocation } from '@insights/domain/value-objects/run-location.vo';
import { DrizzleRunRecordRepository } from '@insights/infrastructure/persistence/drizzle/repositories/run-record.repository';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { SystemClock } from '@platform/time/system-clock';
import type { JournalEntry } from '@runs/application/ports/run-journal.port';
import { RunAttempt } from '@runs/domain/value-objects/run-attempt.vo';
import { DrizzleRunJournal } from '@runs/infrastructure/persistence/drizzle/ledgers/run-journal.ledger';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

import { changing } from './harness-events';
import * as schema from './schema';

export interface AcceptedRun {
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly lineId: string;
  readonly stationId: string;
  readonly taskId: string;
  readonly runId: string;
}

export const journaledChange = async (
  db: DrizzleDatabase,
  runId: string,
  line = 'drainInOrder()',
): Promise<void> => {
  await new DrizzleRunJournal(new DrizzleContext(db), new SystemClock()).append(
    RunAttempt.of(RunId.of(runId), 1),
    changing('Drained it.', line).map((each): JournalEntry => ({
      ...each,
      at: new Date(each.at),
    })),
  );
};

export const acceptedByAPerson = (
  app: INestApplication,
  run: AcceptedRun,
  at = new Date(),
): Promise<void> => decidedByAPerson(app, run, 'accepted', at);

export const decidedByAPerson = async (
  app: INestApplication,
  run: AcceptedRun,
  action: 'accepted' | 'sent-back' | 'passed-on',
  at = new Date(),
  runNumber = 1,
): Promise<void> => {
  const taskId = TaskId.of(run.taskId);
  const ended = RunRecord.empty(
    RunId.of(run.runId),
    run.workspaceId,
    taskId,
  ).recordEnd(
    RunEnd.of({
      location: RunLocation.of({
        teamId: run.teamId,
        lineId: LineId.of(run.lineId),
        stationId: StationId.of(run.stationId),
        taskId,
      }),
      fingerprint: null,
      agentFingerprint: null,
      agentConfig: RunAgentConfig.of({
        harness: 'claude-code',
        model: null,
        effort: null,
        profileKey: null,
        repositories: [],
        skills: [],
      }),
      queuedAt: null,
      startedAt: null,
      endedAt: at,
      ending: 'completed',
      failure: null,
      runNumber,
      queuedMs: 0,
      runningMs: 0,
    }),
  );

  await app
    .get(DrizzleRunRecordRepository)
    .add(
      action === 'passed-on'
        ? ended
        : ended.recordAction(
            PersonAction.of(action, at, UserId.of('user_actor')),
          ),
    );
};

// The correction a person's send-back with a note records on the run: the note names the fault in the work, so calibration reads the run on its sent-back side. A send-back with no note records none (R11-P3-49 follow-up).
export const sentBackWithANote = async (
  db: DrizzleDatabase,
  run: AcceptedRun,
  at = new Date(),
): Promise<void> => {
  await db.insert(schema.correction).values({
    id: randomUUID(),
    workspaceId: run.workspaceId.value,
    teamId: run.teamId.value,
    lineId: run.lineId,
    stationId: run.stationId,
    taskId: run.taskId,
    runId: run.runId,
    source: 'sent-back',
    key: `note:${randomUUID()}`,
    text: 'The order breaks on restart; fix it.',
    notePosition: 1,
    authorId: 'user_actor',
    at,
  });
};
