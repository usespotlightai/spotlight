import type {
  CorrectionGrouperPort,
  GroupedCorrection,
  PatternExample,
  SameMistake,
} from '@maintenance/application/ports/correction-grouper.port';
import type { GroupingNoticesPort } from '@maintenance/application/ports/grouping-notices.port';
import type { LinesPort } from '@maintenance/application/ports/lines.port';
import type {
  ProducingRun,
  WorkPort,
} from '@maintenance/application/ports/work.port';
import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import {
  type GroupingSpend,
  groupingCapOf,
} from '@maintenance/domain/aggregates/grouping-spend.aggregate';
import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import type { TaskGrouping } from '@maintenance/domain/aggregates/task-grouping.aggregate';
import { TaskGroupingVersionConflictError } from '@maintenance/domain/exceptions/task-grouping-version-conflict.error';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { GroupingSpendRepository } from '@maintenance/domain/repositories/grouping-spend.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import type { TaskGroupingRepository } from '@maintenance/domain/repositories/task-grouping.repository';
import { twinFoldsOf } from '@maintenance/domain/services/correction-twins';
import { patternAbsorptionOf } from '@maintenance/domain/services/pattern-absorption';
import {
  countedRunOf,
  pullRequestWriterOfCorrection,
  runOfConcern,
} from '@maintenance/domain/services/producing-run';
import {
  afterNothingToSort,
  afterSorting,
  beforeItsSession,
  sortedByAnswer,
} from '@maintenance/domain/services/sorting-rounds';
import {
  type CorrectionClassification,
  concernedAs,
  NOT_A_PATTERN,
} from '@maintenance/domain/value-objects/correction-classification.vo';
import { makerOf } from '@maintenance/domain/value-objects/correction-source';
import type { PatternConcern } from '@maintenance/domain/value-objects/pattern-concern';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { ErrorReportsPort } from '@shared-kernel/application/ports/error-reports.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import type { TelemetryPort } from '@shared-kernel/application/ports/telemetry.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { JobLoop } from '@shared-kernel/application/services/job-loop';
import { startOf } from '@shared-kernel/domain/cut';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

const MAX_GROUPINGS_AT_ONCE = 1;

const MAX_EXAMPLES = 3;

const MAX_EXAMPLE_TEXT = 600;

// A correction recorded within the day waits this long while Spotlight reads on GitHub whether the base moved under it, so it is grouped once with its cause known. An older one is grouped as it is.
const CAUSE_READ_WAIT_MS = 60_000;

const CAUSE_READ_FOR_MS = 24 * 60 * 60_000;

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
  outside: correction.outside,
});

const exampleOf = (correction: Correction): PatternExample => ({
  source: correction.source,
  text:
    correction.text !== null && correction.text.length > MAX_EXAMPLE_TEXT
      ? `${startOf(correction.text, MAX_EXAMPLE_TEXT)} …`
      : correction.text,
  place: placeOf(correction),
});

const latestOf = (pattern: Pattern) =>
  [...pattern.members]
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, MAX_EXAMPLES);

const keptKeyOf = (
  absorbedInto: ReadonlyMap<string, string>,
  key: string,
): string => {
  let kept = key;

  for (let step = 0; step <= absorbedInto.size; step += 1) {
    const next = absorbedInto.get(kept);

    if (next === undefined) {
      return kept;
    }

    kept = next;
  }

  return kept;
};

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
    private readonly notices: GroupingNoticesPort,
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
      if (grouping.settled) {
        const { session, charge } = grouping.settled;
        await this.groupings.ofTaskLocked(grouping.taskId);
        const holding = await this.spends.holding(grouping.teamId, session);

        if (holding) {
          await this.spends.save(holding.settled(session, charge));
        }
      }

      await this.groupings.save(grouping);
    });
  }

  // The month's spend when it refuses the session, else null once the session is reserved.
  private async refusing(
    grouping: TaskGrouping,
    now: Date,
    capUsd: number,
  ): Promise<GroupingSpend | null> {
    const session = grouping.session;

    if (await this.spends.holding(grouping.teamId, session)) {
      return null;
    }

    const spend = await this.spends.month({
      teamId: grouping.teamId,
      workspaceId: grouping.workspaceId,
      at: now,
    });

    if (!spend.allows(capUsd)) {
      return spend;
    }

    await this.spends.save(spend.reserve(session, capUsd));
    return null;
  }

  private async held(
    grouping: TaskGrouping,
    spend: GroupingSpend,
    lines: number,
    now: Date,
  ): Promise<TaskGrouping> {
    const capUsd = groupingCapOf(lines);
    const until = spend.heldUntil(capUsd, now);
    const about = {
      teamId: grouping.teamId.value,
      taskId: grouping.taskId.value,
    };

    if (!spend.spent(capUsd)) {
      this.logger.info(
        about,
        'Correction grouping: reserved sessions fill the monthly cap; the task looks again once they may have settled',
      );
      return grouping.heldUntil(until);
    }

    this.logger.warn(
      about,
      'Correction grouping: the team spent its monthly cap; the task waits for next month',
    );
    await this.notices.held({
      workspaceId: grouping.workspaceId,
      teamId: grouping.teamId,
      month: spend.month,
      spentUsd: spend.spentUsd,
      capUsd,
      lines,
      until,
    });

    return grouping.heldUntil(until);
  }

  private async openOf(taskId: TaskId): Promise<readonly Correction[]> {
    return (await this.corrections.ofTask(taskId)).filter(
      (each) => !each.classified,
    );
  }

  // The corrections still open, read while the grouping is locked: whoever records one meanwhile waits, and then starts a round for it.
  private async leftOpen(
    grouping: TaskGrouping,
  ): Promise<readonly Correction[]> {
    this.standsAs(grouping, await this.groupings.ofTaskLocked(grouping.taskId));

    return this.openOf(grouping.taskId);
  }

  // Whether a sorting that only the end of the task started may go on to its session. The task is read while the grouping is locked: an end that comes meanwhile waits, and then starts a sorting of its own.
  private goesOnAfterTheEnd(grouping: TaskGrouping): Promise<boolean> {
    return this.transaction.inTransaction(async () => {
      this.standsAs(
        grouping,
        await this.groupings.ofTaskLocked(grouping.taskId),
      );

      const task = await this.work.task(grouping.taskId);
      const next = task
        ? beforeItsSession(grouping, task, await this.paidFor(grouping))
        : grouping;

      if (next) {
        return true;
      }

      await this.groupings.remove(grouping);

      return false;
    });
  }

  private async paidFor(grouping: TaskGrouping): Promise<boolean> {
    return (
      (await this.spends.holding(grouping.teamId, grouping.session)) !== null
    );
  }

  private standsAs(
    grouping: TaskGrouping,
    standing: TaskGrouping | null,
  ): void {
    if (standing?.version !== grouping.version) {
      throw new TaskGroupingVersionConflictError();
    }
  }

  // Null when the grouping was saved with what its session sorted.
  private async grouped(grouping: TaskGrouping): Promise<TaskGrouping | null> {
    const now = this.clock.now();
    const open = await this.openOf(grouping.taskId);

    if (open.length === 0) {
      await this.transaction.inTransaction(async () => {
        const left = await this.leftOpen(grouping);
        const next = afterNothingToSort(
          grouping,
          { left: left.length, paid: await this.paidFor(grouping) },
          now,
        );

        await (next ? this.saved(next) : this.groupings.remove(grouping));
      });
      return null;
    }

    if (!grouping.isDecided && !(await this.goesOnAfterTheEnd(grouping))) {
      return null;
    }

    const task = await this.work.task(grouping.taskId);

    const reading = await this.corrections.causeBeingRead(
      open
        .filter((each) => now.getTime() - each.at.getTime() < CAUSE_READ_FOR_MS)
        .map((each) => each.id),
    );

    if (reading.size > 0) {
      return grouping.heldUntil(new Date(now.getTime() + CAUSE_READ_WAIT_MS));
    }

    const known = (await this.patterns.ofLine(grouping.lineId)).filter(
      (each) => each.source === 'corrections',
    );
    const line = await this.lines.line(grouping.lineId);

    if (!task || !line) {
      return grouping.grouped();
    }

    const runs = open.some((each) => each.place !== null)
      ? await this.work.producingRuns(grouping.taskId)
      : [];

    const lines = await this.lines.countOfTeam(grouping.teamId);
    const outcome = await this.transaction.inTransaction(async () => {
      const refused = await this.refusing(grouping, now, groupingCapOf(lines));

      if (refused) {
        return { kind: 'refused', spend: refused } as const;
      }

      return {
        kind: 'ordered',
        answer: await this.grouper.group({
          workspaceId: grouping.workspaceId,
          taskId: grouping.taskId,
          round: grouping.round,
          basedOnRun: open[open.length - 1].runId,
          taskTitle: task.title,
          corrections: open.map(groupedOf),
          patterns: await this.knownWithExamples(known, grouping.taskId),
        }),
      } as const;
    });

    if (outcome.kind === 'refused') {
      return this.held(grouping, outcome.spend, lines, now);
    }

    const { answer } = outcome;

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

    const sorted = sortedByAnswer(open, new Set(answer.classifications.keys()));

    await this.transaction.inTransaction(async () => {
      this.standsAs(grouping, await this.groupings.ofTask(grouping.taskId));

      // A correction joins the patterns of the line its task was on then.
      await this.patterns.lockLines([
        grouping.lineId,
        ...sorted.map((each) => each.lineId),
      ]);
      const absorbedInto = await this.absorbedSameMistakes(
        grouping.lineId,
        answer.sameMistakes,
        now,
        line.enabled,
      );

      for (const correction of sorted) {
        const classification =
          answer.classifications.get(correction.id.value) ?? NOT_A_PATTERN;
        const writer = pullRequestWriterOfCorrection(runs, correction);
        const concerns = await this.concernsOf(
          correction.lineId,
          classification,
          absorbedInto,
        );
        const counted = countedRunOf([...concerns.values()], correction, {
          change: null,
          pullRequest: writer,
        });
        const attributed = counted
          ? correction.attributedTo(counted)
          : correction;

        // The correction's copy of each pattern says what the pattern itself is about, which calibration reads (R11-P3-47).
        await this.corrections.save(
          attributed.classifiedAs(
            concernedAs(classification, (key) =>
              concerns.get(keptKeyOf(absorbedInto, key)),
            ),
          ),
        );
        await this.joined(
          attributed,
          classification,
          line.enabled,
          absorbedInto,
          writer,
          concerns,
        );
      }

      await this.foldedTwins(grouping.lineId, now, line.enabled);

      const left = await this.leftOpen(grouping);

      await this.saved(
        afterSorting(
          grouping,
          { sorted: sorted.length, left: left.length },
          answer.charge,
        ),
      );
    });

    return null;
  }

  private async knownWithExamples(known: readonly Pattern[], taskId: TaskId) {
    const ids = known.flatMap((each) =>
      latestOf(each).map((member) => member.correctionId),
    );
    const found = ids.length === 0 ? [] : await this.corrections.find(ids);
    const byId = new Map(found.map((each) => [each.id.value, each]));

    return known.map((each) => ({
      key: each.key,
      summary: each.summary,
      type: each.type,
      concerns: each.concerns,
      onThisTask: each.members.some((member) => member.taskId.equals(taskId)),
      examples: latestOf(each).flatMap((member) => {
        const example = byId.get(member.correctionId.value);

        return example ? [exampleOf(example)] : [];
      }),
    }));
  }

  private async absorbedSameMistakes(
    lineId: LineId,
    sameMistakes: readonly SameMistake[],
    now: Date,
    surfaces: boolean,
  ): Promise<ReadonlyMap<string, string>> {
    const absorbedInto = new Map<string, string>();

    for (const each of sameMistakes) {
      const named = await this.patterns.withKey(
        lineId,
        'corrections',
        keptKeyOf(absorbedInto, each.key),
      );
      const into = await this.patterns.withKey(
        lineId,
        'corrections',
        keptKeyOf(absorbedInto, each.into),
      );
      const absorption =
        named && into ? patternAbsorptionOf(named, into) : null;

      if (!absorption) {
        this.logger.info(
          { lineId: lineId.value, key: each.key, into: each.into },
          'Correction grouping: did not absorb a pattern named as the same mistake',
        );
        continue;
      }

      await this.patterns.save(
        absorption.kept.absorbed(
          absorption.absorbed,
          now,
          surfaces,
          each.why ?? null,
        ),
      );
      await this.patterns.save(absorption.absorbed.withdrawn(now));
      absorbedInto.set(absorption.absorbed.key, absorption.kept.key);
      this.logger.info(
        {
          lineId: lineId.value,
          absorbed: absorption.absorbed.key,
          into: absorption.kept.key,
          why: each.why ?? null,
        },
        'Correction grouping: absorbed a pattern into one that names the same mistake',
      );
    }

    return absorbedInto;
  }

  // The nightly merge: patterns that the same correction words were sorted into become one, with why.
  async twinsFolded(lineId: LineId): Promise<void> {
    const line = await this.lines.line(lineId);

    if (!line) {
      return;
    }

    await this.transaction.inTransaction(async () => {
      await this.patterns.ofLineLocked(lineId);
      await this.foldedTwins(lineId, this.clock.now(), line.enabled);
    });
  }

  private async foldedTwins(
    lineId: LineId,
    now: Date,
    surfaces: boolean,
  ): Promise<void> {
    const known = (await this.patterns.ofLine(lineId)).filter(
      (each) => each.source === 'corrections',
    );

    if (!known.some((each) => each.absorbable)) {
      return;
    }

    const ids = known.flatMap((each) =>
      each.members.map((member) => member.correctionId),
    );
    const found = ids.length === 0 ? [] : await this.corrections.find(ids);
    const folds = twinFoldsOf(
      known,
      new Map(found.map((each) => [each.id.value, each.text])),
    );

    if (folds.length > 0) {
      await this.absorbedSameMistakes(lineId, folds, now, surfaces);
    }
  }

  // What the mistakes a correction names are in: each pattern's own, or what the grouper said of a new one.
  private async concernsOf(
    lineId: LineId,
    classification: CorrectionClassification,
    absorbedInto: ReadonlyMap<string, string>,
  ): Promise<Map<string, PatternConcern>> {
    const concerns = new Map<string, PatternConcern>();

    if (classification.verdict !== 'pattern') {
      return concerns;
    }

    for (const named of classification.patterns) {
      const key = keptKeyOf(absorbedInto, named.key);
      const found = await this.patterns.withKey(lineId, 'corrections', key);

      concerns.set(key, found?.concerns ?? named.concerns ?? 'change');
    }

    return concerns;
  }

  private async joined(
    correction: Correction,
    classification: CorrectionClassification,
    surfaces: boolean,
    absorbedInto: ReadonlyMap<string, string>,
    writer: ProducingRun | null,
    concernsOf: ReadonlyMap<string, PatternConcern>,
  ): Promise<void> {
    if (classification.verdict !== 'pattern') {
      return;
    }

    const joinedKeys = new Set<string>();

    for (const named of classification.patterns) {
      const key = keptKeyOf(absorbedInto, named.key);

      if (joinedKeys.has(key)) {
        continue;
      }

      joinedKeys.add(key);
      const found = await this.patterns.withKey(
        correction.lineId,
        'corrections',
        key,
      );
      const concerns = concernsOf.get(key) ?? 'change';
      const member = {
        correctionId: correction.id,
        taskId: correction.taskId,
        stationId: runOfConcern(concerns, correction, {
          change: correction.stationId,
          pullRequest: writer?.stationId ?? null,
        }),
        at: correction.at,
        by: makerOf(correction.source),
        revert: correction.source === 'revert',
      };

      if (!found) {
        await this.patterns.add(
          Pattern.ofCorrection({
            id: PatternId.of(this.ids.generate()),
            workspaceId: correction.workspaceId,
            teamId: correction.teamId,
            lineId: correction.lineId,
            key,
            summary: named.summary,
            type: named.type,
            concerns,
            member,
            surfaces,
          }),
        );
        continue;
      }

      const joined = found.joined(member, surfaces);

      if (joined !== found) {
        await this.patterns.save(joined);
      }
    }
  }
}
