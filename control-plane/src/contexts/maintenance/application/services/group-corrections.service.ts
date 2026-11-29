import type {
  CorrectionGrouperPort,
  GroupedCorrection,
} from '@maintenance/application/ports/correction-grouper.port';
import type { LinesPort } from '@maintenance/application/ports/lines.port';
import type { WorkPort } from '@maintenance/application/ports/work.port';
import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import { nextMonthStart } from '@maintenance/domain/aggregates/grouping-spend.aggregate';
import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import type { TaskGrouping } from '@maintenance/domain/aggregates/task-grouping.aggregate';
import { TaskGroupingVersionConflictError } from '@maintenance/domain/exceptions/task-grouping-version-conflict.error';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { GroupingSpendRepository } from '@maintenance/domain/repositories/grouping-spend.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import type { TaskGroupingRepository } from '@maintenance/domain/repositories/task-grouping.repository';
import {
  type CorrectionClassification,
  NOT_A_PATTERN,
} from '@maintenance/domain/value-objects/correction-classification.vo';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { ErrorReportsPort } from '@shared-kernel/application/ports/error-reports.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import type { TelemetryPort } from '@shared-kernel/application/ports/telemetry.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { JobLoop } from '@shared-kernel/application/services/job-loop';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

const MAX_GROUPINGS_AT_ONCE = 1;

const placeOf = (correction: Correction): string | null => {
  const place = correction.place;

  if (!place) {
    return null;
  }

  const lines = place.lines ? `:${place.lines.start}-${place.lines.end}` : '';

  return nonEmpty(place.path)
    ? `${place.repository.value}/${place.path}${lines}`
    : place.repository.value;
};

const groupedOf = (correction: Correction): GroupedCorrection => ({
  id: correction.id.value,
  source: correction.source,
  text: correction.text,
  place: placeOf(correction),
  commits: correction.pair
    ? { before: correction.pair.before, after: correction.pair.after }
    : null,
});

export class GroupCorrections implements PendingJobsPort {
  readonly name = 'Correction grouping';

  readonly #loop: JobLoop<TaskGrouping, TaskId>;

  constructor(
    private readonly groupings: TaskGroupingRepository,
    private readonly corrections: CorrectionRepository,
    private readonly patterns: PatternRepository,
    private readonly spends: GroupingSpendRepository,
    private readonly grouper: CorrectionGrouperPort,
    private readonly lines: LinesPort,
    private readonly work: WorkPort,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
    private readonly transaction: TransactionPort,
    reports: ErrorReportsPort,
    telemetry: TelemetryPort,
  ) {
    this.#loop = new JobLoop<TaskGrouping, TaskId>(
      {
        name: this.name,
        batchSize: MAX_GROUPINGS_AT_ONCE,
        due: (now) => this.groupings.nextDue(now),
        find: (taskId) => this.groupings.ofTask(taskId),
        save: (grouping) => this.saved(grouping),
        keyOf: (grouping) => grouping.taskId,
        ids: (grouping) => ({
          workspaceId: grouping.workspaceId.value,
          teamId: grouping.teamId.value,
          taskId: grouping.taskId.value,
        }),
        about: (grouping) => ({
          round: grouping.round,
          attempts: grouping.job.attempts,
        }),
        process: (grouping) => this.grouped(grouping),
        stale: (error) => error instanceof TaskGroupingVersionConflictError,
      },
      transaction,
      clock,
      logger,
      reports,
      telemetry,
    );
  }

  processDue(): Promise<void> {
    return this.#loop.processDue();
  }

  idle(): Promise<void> {
    return this.#loop.idle();
  }

  async settled(session: { purpose: string; key: string }): Promise<void> {
    const round = this.grouper.roundOf(session);

    if (!round) {
      return;
    }

    await this.transaction.inTransaction(async () => {
      const grouping = await this.groupings.ofTask(round.taskId);
      const woken = grouping?.wake(round.round, this.clock.now());

      if (grouping && woken && woken !== grouping) {
        await this.groupings.save(woken);
      }
    });
  }

  private saved(grouping: TaskGrouping): Promise<void> {
    return this.transaction.inTransaction(async () => {
      if (grouping.charge) {
        const session = grouping.session;
        const holding = await this.spends.holding(grouping.teamId, session);

        if (holding) {
          await this.spends.save(holding.settled(session, grouping.charge));
        }
      }

      await this.groupings.save(grouping);
    });
  }

  private async reserved(grouping: TaskGrouping, now: Date): Promise<boolean> {
    const session = grouping.session;

    if (await this.spends.holding(grouping.teamId, session)) {
      return true;
    }

    const spend = await this.spends.month({
      teamId: grouping.teamId,
      workspaceId: grouping.workspaceId,
      at: now,
    });

    if (!spend.allows) {
      return false;
    }

    await this.spends.save(spend.reserve(session));
    return true;
  }

  private async grouped(grouping: TaskGrouping): Promise<TaskGrouping> {
    const now = this.clock.now();
    const open = (await this.corrections.ofTask(grouping.taskId)).filter(
      (each) => !each.classified,
    );

    if (open.length === 0) {
      return grouping.grouped();
    }

    const task = await this.work.task(grouping.taskId);
    const known = (await this.patterns.ofLine(grouping.lineId)).filter(
      (each) => each.source === 'corrections',
    );
    const line = await this.lines.line(grouping.lineId);

    if (!task || !line) {
      return grouping.grouped();
    }

    const answer = await this.transaction.inTransaction(async () => {
      if (!(await this.reserved(grouping, now))) {
        return null;
      }

      return this.grouper.group({
        workspaceId: grouping.workspaceId,
        taskId: grouping.taskId,
        round: grouping.round,
        basedOnRun: open[open.length - 1].runId,
        taskTitle: task.title,
        corrections: open.map(groupedOf),
        patterns: known.map((each) => ({
          key: each.key,
          summary: each.summary,
          type: each.type,
        })),
      });
    });

    if (!answer) {
      this.logger.warn(
        { teamId: grouping.teamId.value, taskId: grouping.taskId.value },
        'Correction grouping: the team spent or reserved its monthly cap; the task waits for next month',
      );
      return grouping.heldUntil(nextMonthStart(now));
    }

    if (answer.status === 'waiting') {
      return grouping.mayWaitAgain(now)
        ? grouping.waitJob(now)
        : grouping.grouped();
    }

    if (answer.status === 'failed') {
      this.logger.warn(
        { taskId: grouping.taskId.value, reason: answer.reason },
        'Correction grouping: the session failed; the corrections stay ungrouped',
      );
      return grouping.grouped(answer.charge);
    }

    await this.transaction.inTransaction(async () => {
      const standing = await this.groupings.ofTask(grouping.taskId);

      if (standing?.version !== grouping.version) {
        throw new TaskGroupingVersionConflictError();
      }

      for (const correction of open) {
        const classification =
          answer.classifications.get(correction.id.value) ?? NOT_A_PATTERN;

        await this.corrections.save(correction.classifiedAs(classification));
        await this.joined(correction, classification, line.enabled);
      }
    });

    return grouping.grouped(answer.charge);
  }

  private async joined(
    correction: Correction,
    classification: CorrectionClassification,
    surfaces: boolean,
  ): Promise<void> {
    if (classification.verdict !== 'pattern') {
      return;
    }

    const member = {
      correctionId: correction.id,
      taskId: correction.taskId,
      stationId: correction.stationId,
      at: correction.at,
    };
    const found = await this.patterns.withKey(
      correction.lineId,
      'corrections',
      classification.key,
    );

    if (!found) {
      await this.patterns.add(
        Pattern.ofCorrection({
          id: PatternId.of(this.ids.generate()),
          workspaceId: correction.workspaceId,
          teamId: correction.teamId,
          lineId: correction.lineId,
          key: classification.key,
          summary: classification.summary,
          type: classification.type,
          member,
          surfaces,
        }),
      );
      return;
    }

    const joined = found.joined(member, surfaces);

    if (joined !== found) {
      await this.patterns.save(joined);
    }
  }
}
