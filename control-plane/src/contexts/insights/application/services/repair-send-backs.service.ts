import type {
  RepairedSendBackDto,
  SendBacksRepairDto,
} from '@insights/application/dto/send-backs-repair.dto';
import type { SentBackRunsPort } from '@insights/application/ports/sent-back-runs.port';
import type { TaskActions } from '@insights/domain/aggregates/task-actions.aggregate';
import type { RunRecordRepository } from '@insights/domain/repositories/run-record.repository';
import type { TaskActionsRepository } from '@insights/domain/repositories/task-actions.repository';
import { sendBackCorrectionOf } from '@insights/domain/services/send-back-correction';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { itemAt } from '@shared-kernel/domain/item-at';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

export interface SendBacksPage {
  readonly after: TaskId | null;
  readonly limit: number;
  // Which corrections to save; the others are only told.
  readonly save: 'none' | 'clear' | 'all';
}

interface Repaired extends RepairedSendBackDto {
  readonly unclear: boolean;
}

// Until messages named the run they sent back, Insights counted each for the latest run it had heard the end of, or for none. This counts them for the run Work says they sent back.
export class RepairSendBacks {
  constructor(
    private readonly taskActions: TaskActionsRepository,
    private readonly records: RunRecordRepository,
    private readonly sentBackRuns: SentBackRunsPort,
    private readonly transaction: TransactionPort,
  ) {}

  async page({
    after,
    limit,
    save,
  }: SendBacksPage): Promise<SendBacksRepairDto> {
    const tasks = await this.taskActions.sentBackAfter(after, limit);
    const repaired: Repaired[] = [];

    for (const task of tasks) {
      repaired.push(...(await this.repaired(task, save)));
    }

    const told = ({ unclear: _unclear, ...each }: Repaired) => each;

    return {
      read: tasks.length,
      corrected: repaired.filter((each) => !each.unclear).map(told),
      unclear: repaired.filter((each) => each.unclear).map(told),
      next:
        tasks.length < limit
          ? null
          : (itemAt(tasks, tasks.length - 1)?.taskId.value ?? null),
    };
  }

  // A send-back moves from one run's record to another's. They are saved together, so none is counted for both, or for neither, if a save fails.
  private repaired(
    { taskId, sendBacks }: TaskActions,
    save: SendBacksPage['save'],
  ): Promise<readonly Repaired[]> {
    return this.transaction.inTransaction(async () => {
      const records = new Map(
        (await this.records.ofTasks([taskId])).map((each) => [
          each.runId.value,
          each,
        ]),
      );
      const changed = new Set<string>();
      const repaired: Repaired[] = [];

      for (const sentBack of sendBacks) {
        const run = await this.sentBackRuns.byMessage(taskId, sentBack);
        const correction =
          run &&
          sendBackCorrectionOf(
            [...records.values()].filter((each) =>
              each.end?.location.stationId.equals(sentBack.stationId),
            ),
            sentBack,
            run,
          );

        if (!correction) {
          continue;
        }

        repaired.push({
          taskId: taskId.value,
          at: sentBack.at,
          from: correction.from.map((each) => each.value),
          to: correction.to.value,
          unclear: correction.unclear,
        });

        if (correction.unclear && save !== 'all') {
          continue;
        }

        for (const each of correction.changed) {
          records.set(each.runId.value, each);
          changed.add(each.runId.value);
        }
      }

      if (save !== 'none') {
        for (const each of records.values()) {
          if (changed.has(each.runId.value)) {
            await this.records.save(each);
          }
        }
      }

      return repaired;
    });
  }
}
