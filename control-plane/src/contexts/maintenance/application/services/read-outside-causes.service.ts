import { NoRepositoryAccessError } from '@maintenance/application/errors/no-repository-access.error';
import type { GroupingNoticesPort } from '@maintenance/application/ports/grouping-notices.port';
import type { WorkPort } from '@maintenance/application/ports/work.port';
import type { BaseMovedCauses } from '@maintenance/application/services/base-moved-causes.service';
import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import { CorrectionVersionConflictError } from '@maintenance/domain/exceptions/correction-version-conflict.error';
import { PatternVersionConflictError } from '@maintenance/domain/exceptions/pattern-version-conflict.error';
import { TaskGroupingVersionConflictError } from '@maintenance/domain/exceptions/task-grouping-version-conflict.error';
import type {
  QueuedCorrection,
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
import { afterOneMoreOpen } from '@maintenance/domain/services/sorting-rounds';
import { UpstreamLimitError } from '@shared-kernel/application/errors/upstream-limit.error';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type {
  EntriesApart,
  EntriesApartOf,
} from '@shared-kernel/application/services/entries-apart';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf } from '@shared-kernel/domain/item-at';

const AT_ONCE = 20;

const RETRY_MS = 10 * 60_000;

// GitHub's activity that does not reach a run's pushes may yet be read another day, for a week: activity that has aged out never comes back, so asking stops and the cause is shown as unknown. Access a person restores, within the hour.
const UNKNOWN_AGAIN_MS = 24 * 60 * 60_000;

const UNKNOWN_READS = 7;

const UNANSWERED_AGAIN_MS = 5 * 60_000;

const UNPERMITTED_AGAIN_MS = 60 * 60_000;

type Outcome =
  | 'own'
  | 'moved'
  | 'held'
  | 'unread'
  | 'put-off'
  | 'stuck'
  | 'workspace-rests';

// A stuck send-back not read again for so long is gone.
const STUCK_GONE_MS = 60 * 60_000;

const asksGitHub = ({ correction, found }: UnreadCause): boolean =>
  found === null && correction.source !== 'message';

// Reads by commit order whether corrections recorded earlier came of their base moving, and whether a person's message recorded earlier only answered an outside stop or asked for a retry; groups one that did again with the cause known.
//
// One that fails rests alone. A workspace whose GitHub cannot be asked rests with all that would ask it, and the others are read on.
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
    apart: EntriesApartOf,
  ) {
    this.#entries = apart.job(this.name);
    this.#workspaces = apart.job(this.name);
  }

  readonly #entries: EntriesApart;

  readonly #workspaces: EntriesApart;

  #after: QueuedCorrection | null = null;

  // By team, over one pass through the queue: whose send-backs were read. A team none of whose send-backs is stuck has its notice resolved, so a notice raised before a restart still ends.
  readonly #seen = new Map<string, Correction['teamId']>();

  // Send-backs whose stored patterns cannot be read, by id: their team, and when that was last so.
  readonly #stuck = new Map<string, { team: string; at: number }>();

  async processDue(stopping?: AbortSignal): Promise<void> {
    const pass = { after: this.#after };

    // Kept once the pass ends or stops, so one that starts meanwhile misses nothing before the place this one reached.
    try {
      await this.readDue(pass, stopping);
    } finally {
      this.#after = pass.after;
    }
  }

  private async readDue(
    pass: { after: QueuedCorrection | null },
    stopping?: AbortSignal,
  ): Promise<void> {
    const now = this.clock.now();
    const due = await this.corrections.causeUnread(AT_ONCE, pass.after, now, {
      corrections: this.#entries.resting(),
      workspaces: this.#workspaces.resting(),
    });
    const outcomes: Outcome[] = [];

    for (const each of due) {
      if (stopping?.aborted) {
        return;
      }

      const { correction } = each;
      const asks = asksGitHub(each);

      if (asks && this.#workspaces.rests(correction.workspaceId.value)) {
        continue;
      }

      const worked = await this.#entries.work(
        {
          key: correction.id.value,
          about: {
            workspaceId: correction.workspaceId.value,
            teamId: correction.teamId.value,
            taskId: correction.taskId.value,
          },
          expects: (error) => error instanceof UpstreamError,
        },
        () => this.outcomeOf(each, now),
      );

      pass.after = correction;
      this.#seen.set(correction.teamId.value, correction.teamId);

      // GitHub may be slow to fail, and other jobs wait for this one: the pass goes on at the next call.
      if (worked.kind === 'failed' && asks) {
        return;
      }

      if (worked.kind === 'done') {
        this.keep(correction, worked.value, now);
        outcomes.push(worked.value);
      }
    }

    if (due.length < AT_ONCE) {
      pass.after = null;
      await this.unstuck(now);
    }

    if (outcomes.length > 0) {
      this.logger.info(
        {
          read: outcomes.length,
          moved: outcomes.filter((each) => each === 'moved').length,
          left: outcomes.filter((each) => each === 'held' || each === 'stuck')
            .length,
        },
        'Read whether corrections recorded earlier came of their base moving',
      );
    }
  }

  private keep(
    correction: QueuedCorrection,
    outcome: Outcome,
    now: Date,
  ): void {
    if (outcome === 'stuck') {
      this.#stuck.set(correction.id.value, {
        team: correction.teamId.value,
        at: now.getTime(),
      });
    } else {
      this.#stuck.delete(correction.id.value);
    }

    if (outcome === 'held') {
      this.#entries.rest(
        correction.id.value,
        new Date(now.getTime() + RETRY_MS),
      );
    }
  }

  private async outcomeOf(unread: UnreadCause, now: Date): Promise<Outcome> {
    const correction = firstOf(
      await this.corrections.find([unread.correction.id]),
    );

    if (!correction) {
      return 'unread';
    }

    const read: CauseRead | null =
      unread.found === null
        ? await this.read(correction)
        : {
            kind: 'read',
            cause: unread.found,
            repositories: NONE_ANSWERED,
          };

    if (read === null) {
      return 'workspace-rests';
    }

    await this.answered(correction, read.repositories);

    if (read.kind !== 'read') {
      if (read.kind === 'unpermitted') {
        await this.corrections.causeUnreadUntil(
          correction.id,
          null,
          new Date(now.getTime() + UNPERMITTED_AGAIN_MS),
        );
        return 'put-off';
      }

      // It still counts against its run, as any send-back without a known cause does; the team sees the cause is unknown and may retract it.
      if (unread.unknownReads + 1 >= UNKNOWN_READS) {
        await this.corrections.causeUnknown(
          correction.id,
          unread.unknownReads,
          now,
        );
        this.logger.warn(
          { correctionId: correction.id.value, reads: unread.unknownReads + 1 },
          'GitHub never said whether a correction came of its base moving; its cause is shown as unknown',
        );
        return 'own';
      }

      await this.corrections.causeUnknownUntil(
        correction.id,
        unread.unknownReads,
        new Date(now.getTime() + UNKNOWN_AGAIN_MS),
      );
      return 'put-off';
    }

    const { cause } = read;

    if (cause === null) {
      await this.corrections.causeNotFound(correction.id);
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
      await this.notices.causesStuck({
        workspaceId: correction.workspaceId,
        teamId: correction.teamId,
      });
      await this.corrections.causeUnreadUntil(
        correction.id,
        cause,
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

  private async unstuck(now: Date): Promise<void> {
    for (const [id, { at }] of this.#stuck) {
      if (at + STUCK_GONE_MS < now.getTime()) {
        this.#stuck.delete(id);
      }
    }

    const stuck = new Set([...this.#stuck.values()].map((each) => each.team));

    for (const [value, team] of this.#seen) {
      const worked = stuck.has(value)
        ? null
        : await this.#entries.work(
            { key: `notice of ${value}`, about: { teamId: value } },
            () => this.notices.causesUnstuck(team),
          );

      if (worked === null || worked.kind === 'done') {
        this.#seen.delete(value);
      }
    }
  }

  // Null when its workspace's GitHub cannot be asked, which rests then.
  private async read(correction: Correction): Promise<CauseRead | null> {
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

    const workspace = correction.workspaceId.value;

    try {
      const read = await this.causes.of(task, correction);

      this.#workspaces.answered(workspace);

      return read;
    } catch (error) {
      if (error instanceof UpstreamLimitError) {
        this.#workspaces.rest(workspace, error.resetsAt);
      } else if (error instanceof NoRepositoryAccessError) {
        this.#workspaces.rest(workspace);
      } else {
        // What GitHub does not answer for one correction, it likely does not for the workspace's next either, and each may take long to fail.
        if (error instanceof UpstreamError) {
          this.#workspaces.rest(
            workspace,
            new Date(this.clock.now().getTime() + UNANSWERED_AGAIN_MS),
          );
        }
        throw error;
      }

      this.logger.info(
        { workspaceId: workspace, reason: error.message },
        'GitHub cannot be asked for a workspace now, so its corrections are read later',
      );

      return null;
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

    let changed = false;

    for (const pattern of holding) {
      const without = pattern.without(correction.id, now);

      if (without !== pattern) {
        changed = true;
        await this.patterns.save(without);
      }
    }

    const caused = correction.causedOutside(cause);

    if (caused !== correction) {
      changed = true;
      await this.corrections.save(caused);
    }
    await this.corrections.causeRead([correction.id]);

    // Another reading was first, and has the task sorted again. Its grouping stays unlocked, or the sorting that is due would pass it over.
    if (!changed) {
      return false;
    }

    const grouping = await this.groupings.ofTaskLocked(correction.taskId);
    const again = grouping && afterOneMoreOpen(grouping);

    if (grouping && again && again !== grouping) {
      await this.groupings.save(again);
    }

    return false;
  }
}
