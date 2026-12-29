import type { RunEndingsPort } from '@insights/application/ports/run-endings.port';
import type {
  RunFactOwner,
  RunFactsPort,
} from '@insights/application/ports/run-facts.port';
import type { SendBackCausesPort } from '@insights/application/ports/send-back-causes.port';
import { runStopOf } from '@insights/application/services/run-stop';
import { PullRequestRecord } from '@insights/domain/aggregates/pull-request-record.aggregate';
import type { RunRecord } from '@insights/domain/aggregates/run-record.aggregate';
import type { PullRequestRecordRepository } from '@insights/domain/repositories/pull-request-record.repository';
import type {
  EndedRun,
  RunRecordRepository,
} from '@insights/domain/repositories/run-record.repository';
import type { TaskActionsRepository } from '@insights/domain/repositories/task-actions.repository';
import { followedAtOf } from '@insights/domain/services/followed-run';
import type {
  RunFact,
  TaskOpeningFact,
} from '@insights/domain/value-objects/run-fact.vo';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type {
  EntriesApart,
  Entry,
} from '@shared-kernel/application/services/entries-apart';
import { itemAt } from '@shared-kernel/domain/item-at';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface RunFactsDrift {
  readonly checked: number;
  readonly repaired: readonly string[];
}

export interface RunFactsMaintenance {
  // Both project each task on its own, kept apart as given, so one that fails keeps no other customer's facts from being right.
  repairEndedSince(since: Date, tasks: EntriesApart): Promise<RunFactsDrift>;

  projectWithoutStationOutcome(tasks: EntriesApart): Promise<number>;

  projectUnsettledAmong(runIds: readonly RunId[]): Promise<void>;

  rebuild(owner: RunFactOwner): Promise<number>;

  workspaces(): Promise<readonly string[]>;
}

const AT_ONCE = 100;

const placeKey = (workspaceId: string, taskId: string): string =>
  `${workspaceId}\u0000${taskId}`;

const withTaskRecords = (
  records: readonly RunRecord[],
  taskRecords: readonly RunRecord[],
): readonly RunRecord[] => {
  const byRun = new Map(records.map((each) => [each.runId.value, each]));

  for (const each of taskRecords) {
    byRun.set(each.runId.value, byRun.get(each.runId.value) ?? each);
  }

  return [...byRun.values()];
};

const distinct = (taskIds: readonly TaskId[]): readonly TaskId[] => [
  ...new Map(taskIds.map((each) => [each.value, each])).values(),
];

const tasksOf = (records: readonly RunRecord[]): readonly TaskId[] =>
  [
    ...new Set(
      records.flatMap((each) => (each.taskId ? [each.taskId.value] : [])),
    ),
  ]
    .sort()
    .map(TaskId.of);

// A run whose fact is projected again, with its task when it has one.
interface Drifted {
  readonly runId: RunId;
  readonly taskId: TaskId | null;
  readonly workspaceId?: WorkspaceId;
}

const entryOf = ({ runId, taskId, workspaceId }: Drifted): Entry => ({
  key: taskId?.value ?? runId.value,
  about: {
    runId: runId.value,
    ...(taskId ? { taskId: taskId.value } : {}),
    ...(workspaceId ? { workspaceId: workspaceId.value } : {}),
  },
});

export class ProjectRunFacts implements RunFactsMaintenance {
  constructor(
    private readonly records: RunRecordRepository,
    private readonly taskActions: TaskActionsRepository,
    private readonly pullRequests: PullRequestRecordRepository,
    private readonly facts: RunFactsPort,
    private readonly endings: RunEndingsPort,
    private readonly sendBacks: SendBackCausesPort,
    private readonly transaction: TransactionPort,
  ) {}

  ofRuns(runIds: readonly RunId[]): Promise<void> {
    if (runIds.length === 0) {
      return Promise.resolve();
    }

    return this.transaction.inTransaction(async () => {
      const records = await this.records.ofRuns(runIds);
      const projectedTasks = await this.facts.tasksOfRuns(runIds);

      const tasks = distinct([...tasksOf(records), ...projectedTasks]);

      await this.facts.lockTasks(tasks);

      const taskRecords = await this.records.ofTasks(tasks);
      const projected = await this.factsOf(
        withTaskRecords(records, taskRecords),
        taskRecords,
      );
      const kept = new Set(projected.map((each) => each.runId.value));

      await this.facts.put(projected);
      await this.facts.drop(runIds.filter((each) => !kept.has(each.value)));
    });
  }

  ofTasks(taskIds: readonly TaskId[]): Promise<void> {
    if (taskIds.length === 0) {
      return Promise.resolve();
    }

    return this.transaction.inTransaction(async () => {
      await this.facts.lockTasks(taskIds);

      const records = await this.records.ofTasks(taskIds);
      const projected = await this.factsOf(records, records);
      const kept = new Set(projected.map((each) => each.runId.value));

      await this.facts.put(projected);
      await this.facts.drop(
        (await this.facts.runsOfTasks(taskIds)).filter(
          (each) => !kept.has(each.value),
        ),
      );
    });
  }

  async rebuild(owner: RunFactOwner): Promise<number> {
    let after: RunId | null = null;
    let rebuilt = 0;

    for (;;) {
      const runIds = await this.records.runIdsOf(
        {
          workspaceId: owner.workspaceId,
          teamId: owner.kind === 'team' ? owner.teamId : null,
        },
        after,
        AT_ONCE,
      );
      const last = itemAt(runIds, runIds.length - 1);

      if (last === undefined) {
        break;
      }

      await this.ofRuns(runIds);
      rebuilt += runIds.length;
      after = last;
    }

    const stored = await this.facts.runsOf(owner);

    for (let at = 0; at < stored.length; at += AT_ONCE) {
      await this.dropOrphans(stored.slice(at, at + AT_ONCE));
    }

    return rebuilt;
  }

  // Projects again, a batch at a time, the facts stored before they kept their station outcome.
  async projectWithoutStationOutcome(tasks: EntriesApart): Promise<number> {
    const found = await this.facts.withoutStationOutcome(
      AT_ONCE,
      tasks.resting(),
    );

    await this.eachTask(found, tasks);

    return found.length;
  }

  // Projects again those of the runs whose fact has no station outcome yet, or was judged on a send-back cause or correction maintenance no longer reads, so a reader never takes a stale fact for a success or a failure, whether or not maintenance's ask to judge the run again came first.
  async projectUnsettledAmong(runIds: readonly RunId[]): Promise<void> {
    const stored = await this.facts.storedCausesAmong(runIds);

    if (stored.size === 0) {
      return;
    }

    const runs = [...stored.keys()].map((each) => RunId.of(each));
    const causes = await this.sendBacks.outsideAmong(runs);
    const faulted = await this.sendBacks.faultedAmong(runs);

    await this.ofRuns(
      [...stored]
        .filter(
          ([runId, each]) =>
            !each.outcomeStored ||
            each.sendBackCause !== (causes.get(runId) ?? null) ||
            (each.correctedAt?.getTime() ?? null) !==
              (faulted.get(runId)?.getTime() ?? null),
        )
        .map(([runId]) => RunId.of(runId)),
    );
  }

  async repairEndedSince(
    since: Date,
    tasks: EntriesApart,
  ): Promise<RunFactsDrift> {
    const drifted = new Map<string, Drifted>();
    let after: RunId | null = null;
    let checked = 0;

    for (;;) {
      const ended = await this.records.endedSince(since, after, AT_ONCE);
      const last = itemAt(ended, ended.length - 1);

      if (last === undefined) {
        break;
      }

      checked += ended.length;

      for (const each of await this.differingAmong(ended, tasks)) {
        drifted.set(each.runId.value, each);
      }

      after = last.runId;
    }

    for (const runId of await this.orphansOf(
      await this.facts.runsEndedSince(since),
    )) {
      drifted.set(runId.value, { runId, taskId: null });
    }

    const repaired = await this.eachTask([...drifted.values()], tasks);

    return { checked, repaired: repaired.map((each) => each.value) };
  }

  // Reads a page together. When that fails, each run is read on its own, to go on with the others past the one that fails.
  private async differingAmong(
    ended: readonly EndedRun[],
    tasks: EntriesApart,
  ): Promise<readonly Drifted[]> {
    const compared = async (
      runs: readonly EndedRun[],
    ): Promise<readonly Drifted[]> => {
      const some = await this.records.ofRuns(runs.map((each) => each.runId));
      const differing = new Set(
        (
          await this.facts.differing(
            await this.factsOf(some, await this.records.ofTasks(tasksOf(some))),
          )
        ).map((each) => each.value),
      );

      return some.filter((each) => differing.has(each.runId.value));
    };

    try {
      return await compared(ended);
    } catch {
      const found: Drifted[] = [];

      for (const run of ended) {
        const alone = await tasks.work(entryOf(run), () => compared([run]));

        found.push(...(alone.kind === 'done' ? alone.value : []));
      }

      return found;
    }
  }

  // Projects the runs again, each task in a transaction of its own, and returns those projected.
  private async eachTask(
    runs: readonly Drifted[],
    tasks: EntriesApart,
  ): Promise<readonly RunId[]> {
    const byTask = new Map<string, { of: Drifted; runIds: RunId[] }>();

    for (const each of runs) {
      const { key } = entryOf(each);
      const task = byTask.get(key) ?? { of: each, runIds: [] };

      task.runIds.push(each.runId);
      byTask.set(key, task);
    }

    const projected: RunId[] = [];

    for (const { of, runIds } of byTask.values()) {
      const worked = await tasks.work(entryOf(of), () => this.ofRuns(runIds));

      projected.push(...(worked.kind === 'done' ? runIds : []));
    }

    return projected;
  }

  async workspaces(): Promise<readonly string[]> {
    return (await this.facts.workspaces()).map((each) => each.value);
  }

  private async dropOrphans(runIds: readonly RunId[]): Promise<void> {
    const orphans = await this.orphansOf(runIds);

    if (orphans.length > 0) {
      await this.ofRuns(orphans);
    }
  }

  private async orphansOf(runIds: readonly RunId[]): Promise<readonly RunId[]> {
    const orphans: RunId[] = [];

    for (let at = 0; at < runIds.length; at += AT_ONCE) {
      const batch = runIds.slice(at, at + AT_ONCE);
      const ended = new Set(
        (await this.records.endedAmong(batch)).map((each) => each.value),
      );

      orphans.push(...batch.filter((each) => !ended.has(each.value)));
    }

    return orphans;
  }

  private async factsOf(
    records: readonly RunRecord[],
    siblings: readonly RunRecord[],
  ): Promise<readonly RunFact[]> {
    const ended = records.filter((each) => each.hasEnded);
    const tasks = tasksOf(ended);

    if (tasks.length === 0) {
      return [];
    }

    const openings = new Map<string, TaskOpeningFact>();

    for (const each of await this.taskActions.ofTasks(tasks)) {
      if (each.opening) {
        openings.set(placeKey(each.workspaceId.value, each.taskId.value), {
          by: each.opening.by,
          at: each.opening.at,
        });
      }
    }

    const owned = new Map<string, PullRequestRecord[]>();
    const taskRecords = new Map<string, RunRecord[]>();

    for (const each of withTaskRecords(ended, siblings)) {
      if (each.taskId) {
        const key = placeKey(each.workspaceId.value, each.taskId.value);
        taskRecords.set(key, [...(taskRecords.get(key) ?? []), each]);
      }
    }

    const outside = await this.sendBacks.outsideAmong(
      ended.map((each) => each.runId),
    );
    const faulted = await this.sendBacks.faultedAmong(
      ended.map((each) => each.runId),
    );

    for (const each of await this.pullRequests.ownedBy(tasks)) {
      if (each.owner) {
        const key = placeKey(each.workspaceId.value, each.owner.taskId.value);
        owned.set(key, [...(owned.get(key) ?? []), each]);
      }
    }

    return ended.flatMap((record) => {
      const key = placeKey(
        record.workspaceId.value,
        record.taskId?.value ?? '',
      );
      const fact = record.factWith(
        openings.get(key) ?? null,
        PullRequestRecord.taskPullRequestsOf(owned.get(key) ?? []),
        followedAtOf(
          record,
          taskRecords.get(key) ?? [],
          PullRequestRecord.baseMovedConflictsOf(owned.get(key) ?? []),
        ),
        record.end ? this.endings.outsideCauseOf(runStopOf(record.end)) : null,
        outside.get(record.runId.value) ?? null,
        faulted.get(record.runId.value) ?? null,
      );

      return fact ? [fact] : [];
    });
  }
}
