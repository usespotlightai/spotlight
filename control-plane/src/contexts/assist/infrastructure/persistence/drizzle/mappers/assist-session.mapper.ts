import {
  type AssistProgress,
  AssistSession,
} from '@assist/domain/aggregates/assist-session.aggregate';
import { isAssistFailureReason } from '@assist/domain/value-objects/assist-failure-reason.vo';
import { AssistPurpose } from '@assist/domain/value-objects/assist-purpose.vo';
import { AssistSessionId } from '@assist/domain/value-objects/assist-session-id.vo';
import { AssistSessionKey } from '@assist/domain/value-objects/assist-session-key.vo';
import type { assistSession } from '@assist/infrastructure/persistence/drizzle/schemas/assist-session.schema';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { ModelCall } from '@shared-kernel/domain/value-objects/model-usage.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

type Row = typeof assistSession.$inferSelect;

const inconsistent = (because: string): never => {
  throw new InconsistentStateError('assist session', because);
};

const modelOf = (row: Row): string =>
  row.model ?? inconsistent(`was ${row.status} without a model`);

const NOT_SETTLED_WHEN = 'is settled exactly when it submitted or failed';

const unsettled = (row: Row, progress: AssistProgress): AssistProgress =>
  row.settledAt === null ? progress : inconsistent(NOT_SETTLED_WHEN);

const settledAtOf = (row: Row): Date =>
  row.settledAt ?? inconsistent(NOT_SETTLED_WHEN);

const progressOf = (row: Row): AssistProgress => {
  switch (row.status) {
    case 'ordered':
      return unsettled(row, { kind: 'ordered' });
    case 'running':
      return unsettled(row, { kind: 'running', model: modelOf(row) });
    case 'submitted':
      return {
        kind: 'submitted',
        model: modelOf(row),
        result: row.result ?? inconsistent('was submitted without a result'),
        settledAt: settledAtOf(row),
      };
    case 'failed':
      return nonEmpty(row.failure) && isAssistFailureReason(row.failure)
        ? { kind: 'failed', reason: row.failure, settledAt: settledAtOf(row) }
        : inconsistent(`failed for an unknown reason ${row.failure}`);
    default:
      return inconsistent(`has an unknown status ${row.status}`);
  }
};

const usageOf = (row: Row): ModelCall | null =>
  row.usageRecorded
    ? {
        inputTokens: row.inputTokens,
        outputTokens: row.outputTokens,
        cost:
          row.cost !== null && row.currency !== null
            ? { amount: row.cost, currency: row.currency }
            : null,
      }
    : null;

export const toSession = (row: Row): AssistSession =>
  AssistSession.rehydrate({
    id: AssistSessionId.of(row.id),
    workspaceId: WorkspaceId.of(row.workspaceId),
    purpose: AssistPurpose.of(row.purpose),
    key: AssistSessionKey.of(row.key),
    basedOn: RunId.of(row.basedOnRunId),
    run: RunId.of(row.runId),
    resultSchema: row.resultSchema,
    progress: progressOf(row),
    usage: usageOf(row),
    orderedAt: row.orderedAt,
    runEndedAt: row.runEndedAt,
    version: row.version,
  });
