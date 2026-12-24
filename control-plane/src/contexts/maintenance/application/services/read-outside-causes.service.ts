import type { GroupingNoticesPort } from '@maintenance/application/ports/grouping-notices.port';
import type { WorkPort } from '@maintenance/application/ports/work.port';
import type { BaseMovedCauses } from '@maintenance/application/services/base-moved-causes.service';
import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import { CorrectionVersionConflictError } from '@maintenance/domain/exceptions/correction-version-conflict.error';
import { PatternVersionConflictError } from '@maintenance/domain/exceptions/pattern-version-conflict.error';
import { TaskGroupingVersionConflictError } from '@maintenance/domain/exceptions/task-grouping-version-conflict.error';
import type {
  CorrectionRepository,
  UnreadCause,
} from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import type { RepositoryRefusalsRepository } from '@maintenance/domain/repositories/repository-refusals.repository';
import type { TaskGroupingRepository } from '@maintenance/domain/repositories/task-grouping.repository';
import {
  type CauseRead,
  NONE_ANSWERED,
  type OutsideCause,
  outsideCauseOfMessage,
  type RepositoriesAnswered,
} from '@maintenance/domain/services/outside-cause';
import { UpstreamLimitError } from '@shared-kernel/application/errors/upstream-limit.error';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { itemAt } from '@shared-kernel/domain/item-at';

const AT_ONCE = 20;

const RETRY_MS = 10 * 60_000;

// GitHub's activity that does not reach a run's pushes may yet be read another day, for a week: activity that has aged out never comes back, so asking stops and the cause is shown as unknown. Access a person restores, within the hour.
const UNKNOWN_AGAIN_MS = 24 * 60 * 60_000;

const UNKNOWN_READS = 7;

const UNPERMITTED_AGAIN_MS = 60 * 60_000;

type Outcome = 'own' | 'moved' | 'held' | 'unread' | 'put-off' | 'stuck';

// GitHub did not answer, or its allowance is kept for live work until it resets: the pass stops and reads on then.
interface Unanswered {
  readonly kind: 'unanswered';
  readonly until: Date | null;
}

// Reads by commit order whether corrections recorded earlier came of their base moving, and whether a person's message recorded earlier only answered an outside stop or asked for a retry; groups one that did again with the cause known.
export class ReadOutsideCauses implements PendingJobsPort {
  readonly name = 'Outside cause reading';

  constructor(
    private readonly corrections: CorrectionRepository,
    private readonly patterns: PatternRepository,
    private readonly groupings: TaskGroupingRepository,
    private readonly work: Pick<WorkPort, 'task' | 'stopAnswered'>,
    private readonly causes: BaseMovedCauses,
    private readonly refusals: RepositoryRefusalsRepository,
    private readonly notices: Pick<
      GroupingNoticesPort,
      'causesUnreadable' | 'causesReadable' | 'causesStuck' | 'causesUnstuck'
    >,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
    private readonly logger: LoggerPort,
  ) {}

  #after: Correction | null = null;

  #leftThisPass = 0;

  #restsUntil: Date | null = null;

  // By team, over one pass through the queue: whose send-backs were read, and whose stayed stuck. A team read with none stuck has its notice resolved, so a notice raised before a restart still ends.
  readonly #seen = new Map<string, Correction['teamId']>();

  readonly #stuck = new Set<string>();

  async processDue(): Promise<void> {
    const now = this.clock.now();

    if (this.#restsUntil && now.getTime() < this.#restsUntil.getTime()) {
      return;
    }

    const due = await this.corrections.causeUnread(AT_ONCE, this.#after, now);
    const outcomes: Outcome[] = [];

    for (const each of due) {
      const outcome = await this.outcomeOf(each, now);
      const team = each.correction.teamId;

      this.#seen.set(team.value, team);
      if (outcome === 'stuck' && !this.#stuck.has(team.value)) {
        this.#stuck.add(team.value);
        await this.notices.causesStuck({
          workspaceId: each.correction.workspaceId,
          teamId: team,
        });
      }

      if (typeof outcome !== 'string') {
        this.#restsUntil = outcome.until ?? new Date(now.getTime() + RETRY_MS);
        this.logger.info(
          { read: outcomes.length, until: this.#restsUntil.toISOString() },
          'GitHub did not say whether a correction came of its base moving; reading again later',
        );
        return;
      }

      outcomes.push(outcome);
    }

    const left = outcomes.filter(
      (each) => each === 'held' || each === 'stuck',
    ).length;

    this.#leftThisPass += left;

    if (due.length < AT_ONCE) {
      this.#restsUntil =
        this.#leftThisPass > 0 ? new Date(now.getTime() + RETRY_MS) : null;
      this.#after = null;
      this.#leftThisPass = 0;
      await this.unstuck();
    } else {
      this.#after = itemAt(due, due.length - 1)?.correction ?? null;
    }

    if (due.length > 0) {
      this.logger.info(
        {
          read: due.length,
          moved: outcomes.filter((each) => each === 'moved').length,
          left,
        },
        'Read whether corrections recorded earlier came of their base moving',
      );
    }
  }

  private async outcomeOf(
    unread: UnreadCause,
    now: Date,
  ): Promise<Outcome | Unanswered> {
    const { correction } = unread;
    const read: CauseRead | Unanswered =
      unread.found === null
        ? await this.read(correction)
        : {
            kind: 'read',
            cause: unread.found,
            repositories: NONE_ANSWERED,
          };

    if (read.kind === 'unanswered') {
      return read;
    }

    await this.answered(correction, read.repositories);

    if (read.kind !== 'read') {
      if (read.kind === 'unpermitted') {
        await this.corrections.causeUnreadUntil(
          correction.id,
          new Date(now.getTime() + UNPERMITTED_AGAIN_MS),
        );
        return 'put-off';
      }

      // It still counts against its run, as any send-back without a known cause does; the team sees the cause is unknown and may retract it.
      if (unread.unknownReads + 1 >= UNKNOWN_READS) {
        await this.corrections.causeUnknown(correction.id, now);
        this.logger.warn(
          { correctionId: correction.id.value, reads: unread.unknownReads + 1 },
          'GitHub never said whether a correction came of its base moving; its cause is shown as unknown',
        );
        return 'own';
      }

      await this.corrections.causeUnknownUntil(
        correction.id,
        new Date(now.getTime() + UNKNOWN_AGAIN_MS),
      );
      return 'put-off';
    }

    const { cause } = read;

    if (cause === null) {
      await this.corrections.causeRead([correction.id]);
      return 'own';
    }

    // What GitHub said is kept before it is recorded, so a pass that fails to record it does not ask GitHub again.
    if (unread.found === null) {
      await this.corrections.causeFound(correction.id, cause);
    }

    try {
      const held = await this.transaction.inTransaction(() =>
        this.recorded(correction, cause, now),
      );

      return held ? 'held' : 'moved';
    } catch (error) {
      if (
        error instanceof CorrectionVersionConflictError ||
        error instanceof PatternVersionConflictError ||
        error instanceof TaskGroupingVersionConflictError
      ) {
        return 'unread';
      }

      if (!(error instanceof InconsistentStateError)) {
        throw error;
      }

      // One correction whose patterns cannot be read must not hold up the rest: it is read again later.
      this.logger.error(
        { err: error, correctionId: correction.id.value },
        'A stored pattern of a send-back is inconsistent; reading the send-back again later',
      );
      await this.corrections.causeUnreadUntil(
        correction.id,
        new Date(now.getTime() + RETRY_MS),
      );
      return 'stuck';
    }
  }

  // Only reading a repository says that GitHub lets Spotlight read it again, so the notice stays until each refused one was read. The notice changes with what is remembered, so neither is left behind.
  private async answered(
    { workspaceId, teamId }: Correction,
    { read, refused }: RepositoriesAnswered,
  ): Promise<void> {
    if (read.length === 0 && refused.length === 0) {
      return;
    }

    await this.transaction.inTransaction(async () => {
      const known = await this.refusals.forTeamLocked({ workspaceId, teamId });
      // Taken once locked, so it is later than what another reading recorded while this one waited.
      const at = this.clock.now();
      const next = known.answered({ read, refused, at });

      if (next !== known) {
        await this.refusals.save(next);
      }

      const change = next.changeFrom(known);

      if (change.kind === 'none-left') {
        await this.notices.causesReadable(teamId, change.at);
      } else if (change.kind === 'none-known') {
        await this.notices.causesReadable(teamId, null);
      } else if (change.kind === 'newly-refused') {
        await this.notices.causesUnreadable({
          workspaceId,
          teamId,
          refusedAt: change.at,
        });
      }
    });
  }

  private async unstuck(): Promise<void> {
    for (const [value, team] of this.#seen) {
      if (!this.#stuck.has(value)) {
        await this.notices.causesUnstuck(team);
      }
    }
    this.#seen.clear();
    this.#stuck.clear();
  }

  private async read(correction: Correction): Promise<CauseRead | Unanswered> {
    if (correction.source === 'message') {
      const position = correction.notePosition;

      return {
        kind: 'read',
        cause: outsideCauseOfMessage(
          correction.text,
          position === null
            ? null
            : await this.work.stopAnswered(correction.taskId, position),
        ),
        repositories: NONE_ANSWERED,
      };
    }

    const task = await this.work.task(correction.taskId);

    if (!task) {
      return { kind: 'read', cause: null, repositories: NONE_ANSWERED };
    }

    try {
      return await this.causes.of(task, correction);
    } catch (error) {
      if (error instanceof UpstreamLimitError) {
        return { kind: 'unanswered', until: error.resetsAt };
      }

      const about = { err: error, correctionId: correction.id.value };

      // GitHub failing to answer is expected now and then; anything else is a fault to look into, read again after the same rest.
      if (error instanceof UpstreamError) {
        this.logger.warn(
          about,
          'Could not read whether a correction came of its base moving',
        );
      } else {
        this.logger.error(
          about,
          'Reading whether a correction came of its base moving failed',
        );
      }
      return { kind: 'unanswered', until: null };
    }
  }

  // Whether a pattern being filed or fixed holds the correction, so it is tried again later.
  private async recorded(
    correction: Correction,
    cause: OutsideCause,
    now: Date,
  ): Promise<boolean> {
    const holding = (
      await this.patterns.ofLineLocked(correction.lineId)
    ).filter((each) => each.has(correction.id));

    if (holding.some((each) => each.holdsFoundCauses)) {
      return true;
    }

    for (const pattern of holding) {
      const without = pattern.without(correction.id, now);

      if (without !== pattern) {
        await this.patterns.save(without);
      }
    }

    const caused = correction.causedOutside(cause);

    if (caused !== correction) {
      await this.corrections.save(caused);
    }
    await this.corrections.causeRead([correction.id]);

    const grouping = await this.groupings.ofTask(correction.taskId);
    const again = grouping?.decidedAgain();

    if (grouping && again && again !== grouping) {
      await this.groupings.save(again);
    }

    return false;
  }
}
