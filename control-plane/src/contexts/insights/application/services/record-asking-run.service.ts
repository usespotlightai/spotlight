import type { FactRecorder } from '@insights/application/services/fact-recorder.service';
import { RunRecord } from '@insights/domain/aggregates/run-record.aggregate';
import type { RunRecordRepository } from '@insights/domain/repositories/run-record.repository';
import { asksAPerson } from '@insights/domain/services/line-work';
import { FactOwner } from '@insights/domain/value-objects/fact-owner.vo';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface AskReceived {
  readonly runId: RunId | null;
  readonly workspaceId: WorkspaceId;
  readonly taskId: TaskId;
  readonly drivenByAPerson: boolean;
  readonly runAsked: boolean;
  // An agent has the question first, so the run asked no person yet.
  readonly agentFirst: boolean;
}

export class RecordAskingRun {
  constructor(
    private readonly records: RunRecordRepository,
    private readonly recorder: FactRecorder,
    private readonly transaction: TransactionPort,
  ) {}

  async asked(ask: AskReceived): Promise<void> {
    const { runId, workspaceId, taskId } = ask;

    if (!runId || ask.agentFirst || !asksAPerson(ask)) {
      return;
    }

    await this.transaction.inTransaction(() =>
      this.recorder.record(this.records, {
        owner: FactOwner.of(workspaceId, { taskId }),
        deleted: (existing) => existing.delete(),
        load: () => this.records.of(runId),
        fresh: () => RunRecord.empty(runId, workspaceId, taskId),
        change: (record) => record.recordAsked(),
      }),
    );
  }
}
