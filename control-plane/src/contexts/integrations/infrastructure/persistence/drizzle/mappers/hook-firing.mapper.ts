import {
  HOOK_FIRING_SKIPS,
  HookFiring,
  type HookFiringProgress,
} from '@integrations/domain/aggregates/hook-firing.aggregate';
import { CausalChain } from '@integrations/domain/value-objects/causal-chain.vo';
import { HookDefinitionId } from '@integrations/domain/value-objects/hook-definition-id.vo';
import {
  HookEvent,
  type HookEventName,
} from '@integrations/domain/value-objects/hook-event.vo';
import {
  HOOK_FAILURES,
  HookFailure,
  type HookFailureCode,
} from '@integrations/domain/value-objects/hook-failure.vo';
import { HookFiringId } from '@integrations/domain/value-objects/hook-firing-id.vo';
import { HookOccurrenceKey } from '@integrations/domain/value-objects/hook-occurrence-key.vo';
import { HookStepName } from '@integrations/domain/value-objects/hook-step-name.vo';
import type { HookStepOutcome } from '@integrations/domain/value-objects/hook-step-outcome.vo';
import { RunAttemptRef } from '@integrations/domain/value-objects/run-attempt-ref.vo';
import { eventOfRecord } from '@integrations/infrastructure/hooks/hook-event-record';
import type { hookFiring } from '@integrations/infrastructure/persistence/drizzle/schemas/hook.schema';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

type Row = typeof hookFiring.$inferSelect;

const eventNameOf = (row: Row): HookEventName => {
  try {
    return HookEvent.of(row.on).name;
  } catch {
    throw new InconsistentStateError(
      'hook firing',
      `fired on an unknown event (${row.id})`,
    );
  }
};

const isCode = (code: string): code is HookFailureCode =>
  Object.keys(HOOK_FAILURES).includes(code);

const failureOf = (row: Row): HookFailure | null => {
  if (row.failure === null) {
    return null;
  }

  if (!isCode(row.failure) || row.failed === null) {
    throw new InconsistentStateError(
      'hook firing',
      `failed in a way no hook can (${row.id})`,
    );
  }

  return HookFailure.of(row.failure, row.failed);
};

const progressOf = (row: Row): HookFiringProgress => {
  const failure = failureOf(row);

  if (row.state === 'pending') {
    return { kind: 'pending', dueAt: row.dueAt, failure };
  }

  if (row.state === 'working') {
    if (!row.claimedAt) {
      throw new InconsistentStateError(
        'hook firing',
        `is worked on by no one (${row.id})`,
      );
    }

    return { kind: 'working', claimedAt: row.claimedAt, failure };
  }

  if (!row.handledAt) {
    throw new InconsistentStateError(
      'hook firing',
      `finished at no time (${row.id})`,
    );
  }

  if (row.state === 'skipped') {
    const because = HOOK_FIRING_SKIPS.find((skip) => skip === row.skipped);

    if (!because) {
      throw new InconsistentStateError(
        'hook firing',
        `was skipped for no known reason (${row.id})`,
      );
    }

    return { kind: 'skipped', at: row.handledAt, because, failure };
  }

  if (row.state === 'failed') {
    if (failure === null) {
      throw new InconsistentStateError(
        'hook firing',
        `failed for no reason (${row.id})`,
      );
    }

    return { kind: 'failed', at: row.handledAt, failure };
  }

  if (row.state === 'superseded') {
    if (failure === null) {
      throw new InconsistentStateError(
        'hook firing',
        `was superseded without saying so (${row.id})`,
      );
    }

    return { kind: 'superseded', at: row.handledAt, failure };
  }

  return { kind: row.state, at: row.handledAt, failure };
};

type StoredStep = Readonly<Record<string, unknown>>;

const unreadableStep = (id: string, why: string): InconsistentStateError =>
  new InconsistentStateError('hook firing', `stores a step ${why} (${id})`);

const stepOf =
  (id: string) =>
  (stored: StoredStep): HookStepOutcome => {
    const { status } = stored;

    if (typeof stored.name !== 'string' || stored.name.length === 0) {
      throw unreadableStep(id, 'without a name');
    }

    const name = HookStepName.rehydrate(stored.name);

    if (status === 'done') {
      return { name, status, output: stored.output ?? null };
    }

    if (status === 'failed') {
      const { code, reason } = stored;

      if (typeof code !== 'string' || !isCode(code)) {
        throw unreadableStep(
          id,
          `${name.value} that failed in a way no hook can`,
        );
      }

      if (typeof reason !== 'string') {
        throw unreadableStep(id, `${name.value} that failed for no reason`);
      }

      return { name, status, code, reason, output: stored.output ?? null };
    }

    if (status === 'waiting') {
      const until = new Date(String(stored.until));

      if (typeof stored.call !== 'string' || Number.isNaN(until.getTime())) {
        throw unreadableStep(id, `${name.value} that waits on nothing`);
      }

      return { name, status, call: stored.call, until };
    }

    throw unreadableStep(id, `${name.value} in no known status`);
  };

export const toFiring = (row: Row): HookFiring =>
  HookFiring.rehydrate({
    id: HookFiringId.of(row.id),
    hookId: HookDefinitionId.of(row.hookId),
    workspaceId: WorkspaceId.of(row.workspaceId),
    teamId: TeamId.of(row.teamId),
    taskId: TaskId.of(row.taskId),
    run:
      row.runId === null || row.runAttempt === null
        ? null
        : RunAttemptRef.of(RunId.of(row.runId), row.runAttempt),
    stationKey: StationKey.of(row.stationKey),
    on: eventNameOf(row),
    occurrence: HookOccurrenceKey.rehydrate(row.occurrence),
    firedAt: row.firedAt,
    event: eventOfRecord(eventNameOf(row), row.event),
    matched: row.matched,
    cause: CausalChain.read(row.cause),
    link: CausalChain.readLink(row.link),
    steps: row.steps.map(stepOf(row.id)),
    progress: progressOf(row),
    attempts: row.attempts,
    version: row.version,
  });
