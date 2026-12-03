import type { ChatsPort } from '@insights/application/ports/chats.port';
import type { DeletionsPort } from '@insights/application/ports/deletions.port';
import type { TeamRunSpendPort } from '@insights/application/ports/team-run-spend.port';
import type { ConfigChangeOutcomeCommentRepository } from '@insights/domain/repositories/config-change-outcome-comment.repository';
import type { ConfigChangeOutcomeRepository } from '@insights/domain/repositories/config-change-outcome.repository';
import type { PullRequestRecordRepository } from '@insights/domain/repositories/pull-request-record.repository';
import type { RunRecordRepository } from '@insights/domain/repositories/run-record.repository';
import type { ScopedRemoval } from '@insights/domain/repositories/scoped-removal';
import type { StationAlertStateRepository } from '@insights/domain/repositories/station-alert-state.repository';
import type { TaskActionsRepository } from '@insights/domain/repositories/task-actions.repository';
import type { TaskChangeShapeRepository } from '@insights/domain/repositories/task-change-shape.repository';
import type { TaskFailuresRepository } from '@insights/domain/repositories/task-failures.repository';
import { DeletionScope } from '@insights/domain/value-objects/deletion-scope.vo';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';

const AT_ONCE = 200;

interface ScopedLedger {
  removeIn(scope: DeletionScope): Promise<void>;
}

export interface InsightsRepositories {
  readonly records: RunRecordRepository;
  readonly taskActions: TaskActionsRepository;
  readonly failures: TaskFailuresRepository;
  readonly shapes: TaskChangeShapeRepository;
  readonly pullRequests: PullRequestRecordRepository;
  readonly alertStates: StationAlertStateRepository;
  readonly chats: ChatsPort;
  readonly teamRunSpend: TeamRunSpendPort;
  readonly outcomes: ConfigChangeOutcomeRepository;
  readonly outcomeComments: ConfigChangeOutcomeCommentRepository;
}

export class DeleteInsights {
  constructor(
    private readonly repositories: InsightsRepositories,
    private readonly deletions: DeletionsPort,
    private readonly transaction: TransactionPort,
  ) {}

  runRecords(scope: DeletionScope): Promise<void> {
    return this.erase(
      scope,
      this.repositories.records,
      () => null,
      (record) => record.delete(),
    );
  }

  taskActions(scope: DeletionScope): Promise<void> {
    return this.erase(
      scope,
      this.repositories.taskActions,
      () => null,
      (taskActions) => taskActions.delete(),
      (taskActions) => DeletionScope.taskDeletedWith(scope, taskActions.taskId),
    );
  }

  failures(scope: DeletionScope): Promise<void> {
    return this.erase(
      scope,
      this.repositories.failures,
      () => null,
      (failures) => failures.delete(),
    );
  }

  changeShapes(scope: DeletionScope): Promise<void> {
    return this.erase(
      scope,
      this.repositories.shapes,
      () => null,
      (shape) => shape.delete(),
    );
  }

  pullRequests(scope: DeletionScope): Promise<void> {
    return this.erase(
      scope,
      this.repositories.pullRequests,
      (record) => record.erasing(scope),
      (record) => record.delete(),
    );
  }

  alertStates(scope: DeletionScope): Promise<void> {
    return this.erase(
      scope,
      this.repositories.alertStates,
      (alertState) => alertState.erasing(scope),
      (alertState) => alertState.delete(),
    );
  }

  async configChangeOutcomes(scope: DeletionScope): Promise<void> {
    await this.erase(
      scope,
      this.repositories.outcomes,
      () => null,
      (outcome) => outcome.delete(),
    );
    await this.erase(
      scope,
      this.repositories.outcomeComments,
      () => null,
      (comment) => comment.delete(),
    );
  }

  chats(scope: DeletionScope): Promise<void> {
    return this.eraseNoted(scope, this.repositories.chats);
  }

  teamRunSpend(scope: DeletionScope): Promise<void> {
    return this.eraseNoted(scope, this.repositories.teamRunSpend);
  }

  private async erase<A>(
    scope: DeletionScope,
    aggregates: ScopedRemoval<A>,
    erasing: (aggregate: A) => A | null,
    deleting: (aggregate: A) => A,
    deletedWith: (aggregate: A) => DeletionScope | null = () => null,
  ): Promise<void> {
    await this.transaction.inTransaction(() =>
      this.deletions.markDeleted(scope),
    );

    for (;;) {
      const found = await aggregates.ofScope(scope, AT_ONCE);
      let changed = false;

      for (const aggregate of found) {
        const erased = erasing(aggregate);

        if (erased === null) {
          const deleted = deletedWith(aggregate);

          await this.transaction.inTransaction(async () => {
            if (deleted) {
              await this.deletions.markDeleted(deleted);
            }
            await aggregates.save(deleting(aggregate));
          });
          changed = true;
        } else if (erased !== aggregate) {
          await this.transaction.inTransaction(() => aggregates.save(erased));
          changed = true;
        }
      }

      if (found.length < AT_ONCE || !changed) {
        return;
      }
    }
  }

  private eraseNoted(
    scope: DeletionScope,
    ledger: ScopedLedger,
  ): Promise<void> {
    return this.transaction.inTransaction(async () => {
      await this.deletions.markDeleted(scope);
      await ledger.removeIn(scope);
    });
  }
}
