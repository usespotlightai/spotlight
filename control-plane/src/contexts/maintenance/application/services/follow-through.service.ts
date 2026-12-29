import type { ChangeOutcomesPort } from '@maintenance/application/ports/change-outcomes.port';
import type { LinesPort } from '@maintenance/application/ports/lines.port';
import type { PullRequestMergesPort } from '@maintenance/application/ports/pull-request-merges.port';
import type {
  RoutesPort,
  SearchProgress,
  SearchPullRequest,
} from '@maintenance/application/ports/routes.port';
import type {
  CountWindow,
  RunCountsPort,
} from '@maintenance/application/ports/run-counts.port';
import type { WorkPort } from '@maintenance/application/ports/work.port';
import type { PatternFiling } from '@maintenance/application/services/pattern-filing.service';
import type { PatternSignals } from '@maintenance/application/services/pattern-signals.service';
import type { RecordCorrections } from '@maintenance/application/services/record-corrections.service';
import type { StationConfigChecks } from '@maintenance/application/services/station-config-checks.service';
import { lastRevertOf } from '@maintenance/domain/aggregates/correction.aggregate';
import {
  ON_STATION_SUCCESS,
  type Pattern,
} from '@maintenance/domain/aggregates/pattern.aggregate';
import { PatternVersionConflictError } from '@maintenance/domain/exceptions/pattern-version-conflict.error';
import { TaskGroupingVersionConflictError } from '@maintenance/domain/exceptions/task-grouping-version-conflict.error';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import {
  CHANGE_FOLLOWED_FOR_MS,
  CHANGE_VERDICT_WINDOW_MS,
  changeVerdictOf,
  untakenVerdictOf,
  earlyChangeVerdictOf,
  earlyWindowsOf,
  harmVerdictOf,
  type Recurrences,
} from '@maintenance/domain/services/config-change-verdict';
import { unchangedSince } from '@maintenance/domain/services/config-fix';
import { handBackOutcomeOf } from '@maintenance/domain/services/hand-back';
import { searchAskersFirst } from '@maintenance/domain/services/pattern-links';
import { patternSignalOf } from '@maintenance/domain/services/pattern-signal';
import { RUN_DIGEST_RETENTION_MS } from '@maintenance/domain/services/usage-detectors/digest-detection';
import {
  revertedAfter,
  type TimedRevert,
} from '@maintenance/domain/value-objects/correction-revert';
import {
  type FixPullRequest,
  type FixTask,
  landedAgainAt,
  lastMergedAt,
  madeNoEarlierThan,
} from '@maintenance/domain/value-objects/fix-pull-request';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type {
  EntriesApart,
  EntriesApartOf,
} from '@shared-kernel/application/services/entries-apart';
import { EverySoOften } from '@shared-kernel/application/services/every-so-often';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const SWEEP_EVERY_MS = 60 * 60 * 1000;

// Each sweep tries a pattern again that could not be followed through.
const LONGEST_REST_MS = SWEEP_EVERY_MS / 2;

// How long after the outbox recorded that a pull request closed Spotlight lets the outbox deliver the event again when GitHub does not send the files of the fix. The outbox's retries reach past it, so the last ones follow the fix without checking its config, rather than leave the pattern unfollowed.
const CONFIG_FILES_RETRIED_WITHIN_MS = 3 * 60 * 1000;

// How long after a fix merged the hourly sweep asks GitHub again for its files. After that it follows the fix without checking its config, since a deleted repository or a removed GitHub App never answers.
const CONFIG_FILES_SWEPT_WITHIN_MS = 24 * 60 * 60 * 1000;

// GitHub's pull requests are kept for 180 days after they closed, and Spotlight hears of no revert of one it no longer keeps. With days to spare for an event that comes late, a sweep has seen every revert of a fix by then.
const REVERTS_HEARD_WITHIN_MS = 200 * 24 * 60 * 60 * 1000;

const UNDONE_BY_APPLY =
  'An apply brought back the station config from before the change.';

// Whether the sweep no longer asks GitHub for the files of a fix that merged then, or that a run showed then as not taken.
const isPastAskingFor = (since: Date, now: Date): boolean =>
  now.getTime() - since.getTime() >= CONFIG_FILES_SWEPT_WITHIN_MS;

// The window after its search's change, from when the station took it. Empty when Spotlight did not see that, or only after the window ended.
const afterChangeOf = (pattern: Pattern, until: Date): CountWindow => {
  const since = pattern.fixRunsSince ?? until;

  return { from: since.getTime() < until.getTime() ? since : until, to: until };
};

const hasMerged = (progress: SearchProgress): boolean =>
  progress.state === 'proposed' && progress.pullRequest.state === 'merged';

const namedOf = <T extends FixPullRequest & { readonly url: string }>(
  pullRequest: T,
) => ({ ...pullRequest, url: PullRequestUrl.of(pullRequest.url) });

const isOver = (progress: SearchProgress): boolean =>
  progress.state === 'ended' ||
  (progress.state === 'proposed' && progress.pullRequest.state === 'closed');

const proposedFixOf = (progress: SearchProgress, pattern: Pattern): boolean =>
  progress.state === 'proposed' &&
  progress.pullRequest.state === 'merged' &&
  pattern.searchFix?.pullRequest.equals(progress.pullRequest.url) === true;

export class FollowThrough implements PendingJobsPort {
  readonly name = 'Pattern follow-through';

  readonly #sweeps = new EverySoOften(SWEEP_EVERY_MS);

  // The lines asked again, since Spotlight started, for the searches they refused.
  readonly #refusalsAsked = new Set<string>();

  readonly #entries: EntriesApart;

  constructor(
    private readonly patterns: PatternRepository,
    private readonly corrections: CorrectionRepository,
    private readonly recording: RecordCorrections,
    private readonly work: WorkPort,
    private readonly routes: RoutesPort,
    private readonly configs: StationConfigChecks,
    private readonly lines: LinesPort,
    private readonly filing: PatternFiling,
    private readonly runCounts: RunCountsPort,
    private readonly outcomes: ChangeOutcomesPort,
    private readonly signals: PatternSignals,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
    private readonly logger: LoggerPort,
    apart: EntriesApartOf,
    private readonly merges: PullRequestMergesPort,
  ) {
    this.#entries = apart.job(this.name, { longestMs: LONGEST_REST_MS });
  }

  async closed(input: {
    workspaceId: WorkspaceId;
    pullRequest: string;
    merged: boolean;
    // When GitHub closed it, as the sweep reads it from the task; null when GitHub did not say.
    closedAt: Date | null;
    // When the outbox recorded that the pull request closed.
    recordedAt: Date;
  }): Promise<void> {
    const taskId = await this.work.taskWithPullRequest(
      input.workspaceId,
      input.pullRequest,
    );

    if (!taskId) {
      return;
    }

    const task = await this.work.task(taskId);
    const others = (task?.pullRequests ?? []).filter(
      (each) => each.url !== input.pullRequest,
    );
    const pullRequests = [
      ...(await this.dated(taskId, others)),
      {
        url: input.pullRequest,
        merged: input.merged,
        closed: true,
        mergedAt: input.merged ? (input.closedAt ?? input.recordedAt) : null,
      },
    ];

    const named = pullRequests.map(namedOf);
    const reverted = await this.patterns.revertedIn(
      input.workspaceId,
      named.map((each) => each.url),
    );
    const fix = { id: taskId, pullRequests: named };
    const revertsMadeAt = await this.revertsMadeAt(input.workspaceId, reverted);
    const landing = (
      pattern: Pattern,
      now: Date,
      configFiles: readonly string[] | null = null,
    ): Pattern => {
      const by = pattern.fixRevert?.by;

      return pattern.landedAgain(
        fix,
        now,
        configFiles,
        by ? revertsMadeAt.get(by.value) : null,
      );
    };
    // Read first, since it can throw for the outbox to deliver the event again.
    const merging = await this.mergingNow(taskId, reverted, landing);
    const configFiles = await this.configFilesOf(
      merging,
      fix,
      merging?.fixRevert?.fix ?? null,
      this.clock.now().getTime() - input.recordedAt.getTime() >=
        CONFIG_FILES_RETRIED_WITHIN_MS,
    );

    await this.recording.decided(taskId);

    await this.changedWithReverted(input.workspaceId, fix, (pattern, now) => {
      const followed = pattern.followed(pullRequests, now, configFiles ?? []);
      const landed = landing(followed, now, configFiles);

      // Its fix was reverted since the files were read, so they were not read for this. The outbox delivers the event again.
      if (
        landed !== followed &&
        !reverted.some((each) => each.id.equals(pattern.id))
      ) {
        throw new PatternVersionConflictError();
      }

      return landed;
    });
  }

  // A person reverted a merged pull request: when it is the fix of a pattern's task, the fix failed, unless the task landed one again since.
  async reverted(input: {
    workspaceId: WorkspaceId;
    pullRequest: string;
    revertedBy: string;
    reason: string | null;
    // When the outbox recorded the update of the reverted pull request that names the revert.
    recordedAt: Date;
  }): Promise<void> {
    const taskId = await this.work.taskWithPullRequest(
      input.workspaceId,
      input.pullRequest,
    );

    if (!taskId) {
      return;
    }

    const by = PullRequestUrl.of(input.revertedBy);
    const madeAt = await this.merges.mergedAt(input.workspaceId, [by]);
    const revert = {
      madeAt: madeAt.get(by.value) ?? null,
      by,
      reason: input.reason,
      fix: PullRequestUrl.of(input.pullRequest),
    };
    const task = await this.fixTaskOf(taskId);
    const configFiles =
      landedAgainAt(task, revert) === null
        ? []
        : await this.configFilesOf(
            (await this.patterns.fixedIn(taskId)) ??
              firstOf(await this.patterns.allClosedIn(taskId)) ??
              firstOf(await this.revertedOf(input.workspaceId, task)) ??
              firstOf(await this.patterns.cameBackAfter(taskId)) ??
              null,
            task,
            revert.fix,
            this.clock.now().getTime() - input.recordedAt.getTime() >=
              CONFIG_FILES_RETRIED_WITHIN_MS,
          );

    await this.changedWithReverted(input.workspaceId, task, (pattern, now) =>
      pattern.taskFixReverted(revert, task, now, configFiles),
    );
  }

  // The task a pattern was filed to completed without a pull request, so the pattern is watched as any fix is.
  async taskCompleted(taskId: TaskId): Promise<void> {
    const pattern = await this.patterns.fixedIn(taskId);
    const completion = pattern && (await this.completionOf(pattern));

    if (completion) {
      await this.changed(taskId, (current, now) =>
        current.taskCompleted(
          completion.pullRequests,
          now,
          completion.configAppliedAt,
        ),
      );
    }
  }

  // The agent of a pattern's task handed it back to a person with no pull request: the slot frees at once. Already fixed, the pattern is watched as after a completed task; with its cause elsewhere, it goes back to the team with the agent's reason.
  async handedBack(input: {
    taskId: TaskId;
    suggest: string | null;
    note: string | null;
  }): Promise<void> {
    const outcome = handBackOutcomeOf(input.suggest);
    const task = outcome && (await this.work.task(input.taskId));

    if (!task || task.pullRequests.length > 0) {
      return;
    }

    await this.changed(input.taskId, (pattern, now) =>
      outcome === 'fixed'
        ? pattern.taskCompleted([], now, null)
        : pattern.handedBack(input.taskId, input.note ?? '', now),
    );
  }

  // The agent put the task to a person with a suggestion and the task waits for them: the hand-back applies at once, and the task stays for the person to read.
  async turnAwaited(taskId: TaskId): Promise<void> {
    const handBack = await this.work.handBackAwaited(taskId);

    if (handBack) {
      await this.handedBack({ taskId, ...handBack });
    }
  }

  // A search of the workspace came to its result, or the config pull request of one merged, closed or was undone: each pattern that went to one follows it.
  // A pattern a person changed meanwhile is left to them; the others still follow.
  async searchSettled(workspaceId: WorkspaceId): Promise<void> {
    const changed: Pattern[] = [];

    for (const pattern of searchAskersFirst(
      await this.patterns.followingSearches(this.followedSince(), workspaceId),
    )) {
      const followed = await this.searchFollowed(pattern);

      if (followed !== pattern) {
        changed.push(followed);
      }
    }

    // Saved in the transaction of the event, so locked in one order first, as eachChanged does.
    await this.patterns.lock(changed.map((each) => each.id));

    for (const followed of changed) {
      await this.unlessChanged(followed, () => this.patterns.save(followed));
    }
  }

  async processDue(stopping?: AbortSignal): Promise<void> {
    const now = this.clock.now();

    await this.#sweeps.run(now, async () => {
      // Slots are filled even when following a pattern through failed, since a missed event waits for the next sweep.
      try {
        await this.followedThrough(now, stopping);
      } finally {
        await this.slotsFilled(stopping);
      }
    });
  }

  private async followedThrough(
    now: Date,
    stopping?: AbortSignal,
  ): Promise<void> {
    await this.each(
      'fixing',
      searchAskersFirst(await this.patterns.fixing()),
      async (pattern) => {
        // The config of a fix is read before the pattern counts as resolved, so that a fix that did not reach the runs does not resolve it.
        const next = (
          await this.configRead(
            await this.fixRevertedEarlier(await this.searchFollowed(pattern)),
            now,
          )
        ).quiet(now);

        return this.untakenLeft(next, now);
      },
      stopping,
    );

    // A merged config change can be undone after its pattern resolved; a search that ended can look again.
    await this.each(
      'searched',
      searchAskersFirst([
        ...(await this.patterns.resolvedBySearch(this.followedSince())),
        ...(await this.patterns.afterEndedSearches(this.followedSince())),
      ]),
      (pattern) => this.searchFollowed(pattern),
      stopping,
    );

    await this.each(
      'awaiting verdict',
      await this.patterns.awaitingChangeVerdict(),
      (pattern) => this.changeJudged(pattern, now),
      stopping,
    );

    // Also frees the slots of patterns whose task completed, or was handed back, while nothing heard it, as ones stuck since before this release.
    await this.each(
      'filed',
      await this.patterns.filedToTasks(),
      async (pattern) => {
        const completion = await this.completionOf(pattern);
        const next = completion
          ? pattern.taskCompleted(
              completion.pullRequests,
              now,
              completion.configAppliedAt,
            )
          : pattern;

        if (next !== pattern) {
          return next;
        }

        const followed = await this.endedFixFollowed(pattern, now);

        if (followed === pattern && pattern.fixedIn) {
          await this.turnAwaited(pattern.fixedIn);
        }

        return followed;
      },
      stopping,
    );

    // Its fix may have merged after all.
    await this.each(
      'dismissed',
      await this.patterns.closedInTasks(now),
      (pattern) => this.endedFixFollowed(pattern, now),
      stopping,
    );

    // Its fix may have been reverted after it resolved or came back while nothing heard it: the correction that the revert left does not say so by itself.
    await this.each(
      'fixed',
      await this.patterns.fixedInRevertedTasks(
        new Date(now.getTime() - REVERTS_HEARD_WITHIN_MS),
      ),
      (pattern) => this.fixRevertedEarlier(pattern),
      stopping,
    );

    // Its task may have landed the reverted fix again while nothing heard it.
    await this.each(
      'reverted',
      // Nothing tells what merged after a revert made at no known time: that one is left to the team.
      (await this.patterns.waitingAfterReverts()).filter(
        ({ fixRevert }) => fixRevert !== null && fixRevert.madeAt !== null,
      ),
      (pattern) => this.landedAgainFollowed(pattern, now),
      stopping,
    );
  }

  // Follows each through by itself, so that one that fails holds up no other, and saves it if that changed it.
  private async each(
    step: string,
    patterns: readonly Pattern[],
    follow: (pattern: Pattern) => Promise<Pattern>,
    stopping?: AbortSignal,
  ): Promise<void> {
    for (const pattern of patterns) {
      if (stopping?.aborted) {
        return;
      }

      await this.#entries.work(
        {
          key: `${step} ${pattern.id.value}`,
          about: { workspaceId: pattern.workspaceId.value },
          named: { patternId: pattern.id.value },
          expects: (error) => error instanceof UpstreamError,
        },
        () =>
          this.unlessChanged(pattern, async () => {
            const next = await follow(pattern);

            if (next !== pattern) {
              await this.patterns.save(next);
            }
          }),
      );
    }
  }

  // Every pull request of its task ended, but the pattern still counts as filed, or as dismissed although one merged after all: each end was heard while the task did not have that pull request yet or still had another one open, or its event ran out of retries.
  private async endedFixFollowed(
    pattern: Pattern,
    now: Date,
  ): Promise<Pattern> {
    const taskId = pattern.fixedIn ?? pattern.closedTask;
    const task = taskId && (await this.work.task(taskId));

    if (!taskId || !task || !pattern.missedEndOf(task.pullRequests)) {
      return pattern;
    }

    const pullRequests = await this.dated(taskId, task.pullRequests);
    const mergedAt = lastMergedAt(pullRequests);
    const configFiles = await this.configFilesChangedBy(
      pattern,
      { id: taskId, pullRequests: pullRequests.map(namedOf) },
      null,
      mergedAt === null || isPastAskingFor(mergedAt, now),
    );

    // As when the end is heard: a pull request that ended decides the task, so its corrections are sorted.
    await this.recording.decided(taskId);

    return pattern.followed(pullRequests, now, configFiles ?? []);
  }

  // Its task landed the fix again, or that one was reverted too, while nothing heard it. The corrections of the task stay as they are: a fix that lands again groups none.
  private async landedAgainFollowed(
    pattern: Pattern,
    now: Date,
  ): Promise<Pattern> {
    const waitsOn = pattern.fixRevert;
    const taskId =
      waitsOn?.fix &&
      (await this.work.taskWithPullRequest(
        pattern.workspaceId,
        waitsOn.fix.value,
      ));

    if (!waitsOn || !taskId) {
      return pattern;
    }

    const recorded = await this.lastRevertIn(pattern.workspaceId, taskId);
    const task = recorded?.task ?? (await this.fixTaskOf(taskId));
    const madeAt =
      recorded && madeNoEarlierThan(recorded.revert, task.pullRequests);
    // Only one that was surely made after it: the time of an older one may be forgotten by now, as may that of the same one.
    const newer =
      recorded && madeAt && revertedAfter({ madeAt }, waitsOn)
        ? recorded.revert
        : null;
    const configFiles = await this.configFilesLanded(
      pattern,
      task,
      newer ?? waitsOn,
      now,
    );

    return (
      newer ? pattern.taskFixReverted(newer, task, now, configFiles) : pattern
    ).landedAgain(task, now, configFiles);
  }

  private async fixTaskOf(taskId: TaskId): Promise<FixTask> {
    const task = await this.work.task(taskId);

    return {
      id: taskId,
      pullRequests: (await this.dated(taskId, task?.pullRequests ?? [])).map(
        namedOf,
      ),
    };
  }

  // With the task, whose merges say which revert is the last once the time of one is forgotten.
  private async lastRevertIn(
    workspaceId: WorkspaceId,
    taskId: TaskId,
  ): Promise<{ readonly revert: TimedRevert; readonly task: FixTask } | null> {
    const corrections = await this.corrections.ofTask(taskId);
    const reverts = corrections.flatMap(({ revert }) =>
      revert ? [revert.by] : [],
    );

    if (reverts.length === 0) {
      return null;
    }

    const task = await this.fixTaskOf(taskId);
    const revert = lastRevertOf(
      corrections,
      await this.merges.mergedAt(workspaceId, reverts),
      task.pullRequests,
    );

    return revert && { revert, task };
  }

  // When the revert that each of the patterns waits because of was made, by its link.
  private async revertsMadeAt(
    workspaceId: WorkspaceId,
    patterns: readonly Pattern[],
  ): Promise<ReadonlyMap<string, Date>> {
    const unknown = patterns.flatMap(({ fixRevert }) =>
      fixRevert?.by && fixRevert.madeAt === null ? [fixRevert.by] : [],
    );

    return unknown.length === 0
      ? new Map()
      : this.merges.mergedAt(workspaceId, unknown);
  }

  // The pull requests of the task, each with when it merged.
  private async dated<T extends FixPullRequest & { readonly url: string }>(
    taskId: TaskId,
    pullRequests: readonly T[],
  ): Promise<readonly (T & { readonly mergedAt: Date | null })[]> {
    const merges = pullRequests.some((each) => each.merged)
      ? await this.work.mergedPullRequests([taskId])
      : [];

    return pullRequests.map((each) => ({
      ...each,
      mergedAt:
        merges.find((merge) => merge.url === each.url)?.mergedAt ?? null,
    }));
  }

  private followedSince(): Date {
    return new Date(this.clock.now().getTime() - CHANGE_FOLLOWED_FOR_MS);
  }

  // Spotlight may have started with rules that decide a refusal otherwise, so its first sweep asks each again (R11-P3-27).
  private async slotsFilled(stopping?: AbortSignal): Promise<void> {
    for (const line of await this.lines.all()) {
      if (stopping?.aborted) {
        return;
      }

      if (!line.files) {
        continue;
      }

      if (!this.#refusalsAsked.has(line.id.value)) {
        try {
          await this.filing.refusalsAskedAgain(
            { lineId: line.id, stationId: null },
            stopping,
          );
          this.#refusalsAsked.add(line.id.value);
        } catch (error) {
          this.logger.warn(
            { err: error, lineId: line.id.value },
            'Could not ask again for the searches a line refused; Spotlight tries again at its next sweep',
          );
        }
      }

      try {
        await this.filing.fillSlots(line.id, stopping);
      } catch (error) {
        this.logger.warn(
          { err: error, lineId: line.id.value },
          'Could not file the waiting patterns of a line; Spotlight tries again at its next sweep',
        );
      }
    }
  }

  // Read before the patterns are saved, since it asks the lines: the completed task of a filed pattern, and when the line's config was first applied to its station between the task's opening and its completion.
  private async completionOf(pattern: Pattern): Promise<{
    pullRequests: readonly FixPullRequest[];
    configAppliedAt: Date | null;
  } | null> {
    const taskId = pattern.state === 'filed' ? pattern.fixedIn : null;
    const task = taskId && (await this.work.completedTask(taskId));

    if (!task) {
      return null;
    }

    return {
      pullRequests: task.pullRequests,
      configAppliedAt: await this.configs.appliedBetween(
        pattern,
        task.openedAt,
        task.completedAt,
      ),
    };
  }

  // The pattern that the last end of the task's pull requests fixes: one filed there, one Spotlight dismissed as they had all closed, or one whose reverted fix the task lands again.
  private async mergingNow(
    taskId: TaskId,
    reverted: readonly Pattern[],
    landing: (pattern: Pattern, now: Date) => Pattern,
  ): Promise<Pattern | null> {
    const fixed = await this.patterns.fixedIn(taskId);
    const now = this.clock.now();

    return (
      (fixed?.state === 'filed' ? fixed : null) ??
      firstOf(await this.patterns.allClosedIn(taskId)) ??
      reverted.find((each) => landing(each, now) !== each) ??
      null
    );
  }

  // Read before the transaction, since it asks GitHub: the files of the line's station config that the fix that merges now changed, or null when it gave up on GitHub.
  private async configFilesOf(
    pattern: Pattern | null,
    task: FixTask,
    undone: PullRequestUrl | null,
    givingUp: boolean,
  ): Promise<readonly string[] | null> {
    return pattern
      ? this.configFilesChangedBy(pattern, task, undone, givingUp)
      : [];
  }

  // As configFilesOf, for a fix that landed again after a revert and that the sweep finds.
  private async configFilesLanded(
    pattern: Pattern,
    task: FixTask,
    revert: {
      readonly madeAt: Date | null;
      readonly fix: PullRequestUrl | null;
    },
    now: Date,
  ): Promise<readonly string[] | null> {
    const landedAt = landedAgainAt(task, revert);

    return landedAt === null
      ? []
      : this.configFilesChangedBy(
          pattern,
          task,
          revert.fix,
          isPastAskingFor(landedAt, now),
        );
  }

  // A reverted pull request left no change in the config, so only the others count: undone, when its revert is followed now, and each whose revert the corrections of the task record.
  private async configFilesChangedBy(
    pattern: Pattern,
    task: Pick<FixTask, 'id' | 'pullRequests'>,
    undone: PullRequestUrl | null,
    givingUp: boolean,
  ): Promise<readonly string[] | null> {
    const merged = task.pullRequests.filter((each) => each.merged);
    const reverted =
      merged.length > 1
        ? [
            ...(undone ? [undone] : []),
            ...(await this.corrections.ofTask(task.id)).flatMap(
              ({ revert }) => revert?.fix ?? [],
            ),
          ]
        : [];

    return this.configs.configFilesOf(
      pattern,
      merged
        .filter((each) => !reverted.some((one) => one.equals(each.url)))
        .map((each) => each.url.value),
      givingUp,
    );
  }

  private revertedOf(
    workspaceId: WorkspaceId,
    task: FixTask,
  ): Promise<Pattern[]> {
    return this.patterns.revertedIn(
      workspaceId,
      task.pullRequests.map((each) => each.url),
    );
  }

  private async configRead(pattern: Pattern, now: Date): Promise<Pattern> {
    const fix = pattern.configFix;

    if (!pattern.checksConfigFix || !fix) {
      return pattern;
    }

    const read = await this.configs.read(pattern, fix.mergedAt, now);
    const next = pattern.stationConfigRead(read, now);

    if (next.state !== 'surfaced') {
      return next;
    }

    const known = await this.filesReadOnceMore(
      pattern,
      unchangedSince(fix, read),
      now,
    );

    if (known === pattern) {
      return next;
    }

    return known.checksConfigFix
      ? known.stationConfigRead(
          await this.configs.read(known, fix.mergedAt, now),
          now,
        )
      : known;
  }

  // The station seems not to have taken the config of a fix that landed again, but the files may still be those of the reverted one, which no run ever takes. While GitHub does not send them it throws, so that the next sweep asks again, for a day after a run first showed it; then the files it has count.
  private async filesReadOnceMore(
    pattern: Pattern,
    shownAt: Date,
    now: Date,
  ): Promise<Pattern> {
    const taskId = pattern.fixedIn;
    const recorded =
      taskId && (await this.lastRevertIn(pattern.workspaceId, taskId));

    if (!recorded || !pattern.fixedAfter(recorded.revert)) {
      return pattern;
    }

    const { revert, task } = recorded;

    return pattern.taskFixReverted(
      revert,
      task,
      now,
      await this.configFilesChangedBy(
        pattern,
        task,
        revert.fix,
        isPastAskingFor(shownAt, now),
      ),
    );
  }

  // Where the search it went to is: ended without a change, or proposed one whose config pull request merged, closed or was undone.
  private async searchFollowed(followed: Pattern): Promise<Pattern> {
    if (followed.state === 'surfaced' && followed.searchEnd !== null) {
      // A search asked for now replaces the one that ended.
      return followed.filingBlock(this.clock.now()) === 'search-asked'
        ? followed
        : this.searchLookedAgain(followed);
    }
    if (
      followed.route?.kind !== 'search' ||
      (followed.state !== 'fixing' && followed.state !== 'resolved')
    ) {
      return followed;
    }

    const { pattern, progress } = await this.progressOf(followed);

    switch (progress.state) {
      case 'ended':
        return pattern.searchEnded(
          progress.reason,
          this.clock.now(),
          progress.waitsFor,
          // The replays say null for the station's success; on the pattern, null means not known.
          progress.comparedOn ?? ON_STATION_SUCCESS,
          progress.handOver,
        );
      case 'proposed':
        return this.pullRequestFollowed(pattern, progress.pullRequest);
      case 'waiting':
      case 'searching':
      case 'gone':
        return pattern;
    }
  }

  // A search that ended without a change and then reopened its gate (a) waits for new tasks or proposed a change: the pattern follows it again.
  private async searchLookedAgain(ended: Pattern): Promise<Pattern> {
    const { pattern, progress } = await this.progressOf(ended);

    switch (progress.state) {
      case 'waiting':
        return pattern.searchResumed(this.clock.now(), null);
      case 'proposed':
        return progress.pullRequest.state === 'closed'
          ? pattern
          : this.pullRequestFollowed(
              pattern.searchResumed(
                this.clock.now(),
                progress.pullRequest.state === 'merged'
                  ? progress.pullRequest.mergedAt
                  : null,
              ),
              progress.pullRequest,
            );
      // Only the search whose end the pattern keeps: an end of its own, such as a station move, gives none.
      case 'ended':
        return progress.reason === pattern.searchEnd?.reason
          ? pattern.searchEndComparedOn(
              progress.comparedOn ?? ON_STATION_SUCCESS,
            )
          : pattern;
      case 'searching':
      case 'gone':
        return pattern;
    }
  }

  // A pattern that went to its search before Spotlight kept that station may have its corrections elsewhere by now: all its stations are asked, and the one that knows the search is kept. Once its change merged, that is the station whose search proposed it; before, one whose search still goes on goes first, then one whose change merged.
  private async progressOf(
    pattern: Pattern,
  ): Promise<{ pattern: Pattern; progress: SearchProgress }> {
    const askedAt = (stationId: StationId): Promise<SearchProgress> =>
      this.routes.progress({
        patternId: pattern.searchAsk,
        workspaceId: pattern.workspaceId,
        stationId,
      });

    if (pattern.missesSearchStation) {
      const known: { station: StationId; progress: SearchProgress }[] = [];

      for (const station of pattern.stations) {
        const progress = await askedAt(station);

        if (progress.state !== 'gone') {
          known.push({ station, progress });
        }
      }

      const found =
        pattern.searchFix === null
          ? (known.find(
              ({ progress }) => !isOver(progress) && !hasMerged(progress),
            ) ??
            known.find(({ progress }) => hasMerged(progress)) ??
            firstOf(known))
          : known.find(({ progress }) => proposedFixOf(progress, pattern));

      return found
        ? {
            pattern: pattern.searchFoundAt(found.station),
            progress: found.progress,
          }
        : { pattern, progress: { state: 'gone' } };
    }

    return { pattern, progress: await askedAt(pattern.searchedStation) };
  }

  private async pullRequestFollowed(
    followed: Pattern,
    pullRequest: SearchPullRequest,
  ): Promise<Pattern> {
    const now = this.clock.now();
    // A canary's verdict is kept before the pull request's end moves the pattern on.
    const { canary } = pullRequest;
    const pattern = canary ? followed.canaryConcluded(canary) : followed;

    switch (pullRequest.state) {
      case 'open':
        return pattern.searchPullRequestOpen(pullRequest.url);
      case 'blocked':
        return pattern.searchPullRequestBlocked({
          since: pullRequest.since,
          reason: pullRequest.reason,
        });
      case 'closed':
        return pattern.searchEnded(pullRequest.reason, now);
      case 'merged': {
        const merged = pattern.awaitsConfigChange
          ? pattern.configChangeMerged({
              pullRequest: pullRequest.url,
              files: await this.configs.filesOfChange(
                pattern,
                pullRequest.repository,
                pullRequest.path,
              ),
              mergedAt: pullRequest.mergedAt,
              basedOn: pullRequest.basedOn,
              fingerprint: pullRequest.fingerprint,
              takenAt: pullRequest.appliedAt,
            })
          : pattern;
        const live = pullRequest.appliedAt
          ? merged.configChangeTaken(pullRequest.url, pullRequest.appliedAt)
          : merged;
        const { revert } = pullRequest;

        return revert && live.searchFix?.pullRequest.equals(pullRequest.url)
          ? live.fixReverted(
              {
                by: revert.by,
                reason: revert.reason ?? (revert.by ? null : UNDONE_BY_APPLY),
                fix: pullRequest.url,
              },
              now,
            )
          : live;
      }
    }
  }

  // How often the pattern came back per run of its station since the station took its search's change, against the window before the merge: early once it is clear, else at the window end. Nothing to judge when Spotlight did not see the station take it by then.
  private async changeJudged(due: Pattern, now: Date): Promise<Pattern> {
    const mergedAt = due.searchFix?.mergedAt;

    // While a search is asked for, also by an ask that was cut off, the station is that one's; its filing drops this change, and its refusal gives the station back.
    if (!mergedAt || due.searchClaimedAt !== null) {
      return due;
    }

    const pattern = await this.takeFollowed(due);

    const ends = new Date(mergedAt.getTime() + CHANGE_VERDICT_WINDOW_MS);

    if (pattern.watchesStationHarm) {
      return this.harmJudged(pattern, mergedAt, ends, now);
    }

    const take = pattern.takeBy(ends);

    if (now.getTime() < ends.getTime()) {
      if (take === 'not-known') {
        return pattern;
      }

      return pattern.evidence.source === 'usage'
        ? this.usageJudgedEarly(pattern, mergedAt, now)
        : this.changeJudgedEarly(pattern, mergedAt, now);
    }

    if (take !== 'seen') {
      return this.untakenLeft(
        pattern.changeJudged(untakenVerdictOf(take, now, false)),
        now,
      );
    }

    const windows = [
      {
        from: new Date(mergedAt.getTime() - CHANGE_VERDICT_WINDOW_MS),
        to: mergedAt,
      },
      afterChangeOf(pattern, ends),
    ];

    if (pattern.evidence.source === 'usage') {
      const read = await this.usageRecurrences(pattern, mergedAt, ends);

      return (read?.pattern ?? pattern).changeJudged(
        changeVerdictOf(
          read?.before ?? null,
          read?.after ?? null,
          now,
          pattern.recurrenceBasis,
        ),
      );
    }
    const counts = windows.map((each) =>
      pattern.recurrencesBetween(each.from, each.to),
    );
    const runs = counts.includes(null)
      ? []
      : await this.runCounts.atStation(pattern.searchedStation, windows);
    const recurrences = counts.map((count, at) =>
      count === null ? null : { count, runs: runs[at] ?? 0 },
    );

    return pattern.changeJudged(
      changeVerdictOf(
        recurrences[0] ?? null,
        recurrences[1] ?? null,
        now,
        pattern.recurrenceBasis,
      ),
    );
  }

  // Back to the team once its station ran without the change for longer than Spotlight waits to see it taken. A station that ran nothing since the merge may still take it.
  private async untakenLeft(pattern: Pattern, now: Date): Promise<Pattern> {
    const mergedAt = pattern.searchFix?.mergedAt;

    if (!mergedAt || !pattern.missedItsTake) {
      return pattern;
    }

    const runs = firstOf(
      await this.runCounts.atStation(pattern.searchedStation, [
        { from: mergedAt, to: now },
      ]),
    );

    return (runs ?? 0) > 0 ? pattern.changeLeftUntaken(now) : pattern;
  }

  // Whether its station took the merged change by now, also once the pattern is back with the team, whose search is not followed: its change still gets a verdict.
  private async takeFollowed(due: Pattern): Promise<Pattern> {
    if (!due.missesSearchStation && !due.awaitsTake) {
      return due;
    }

    const { pattern, progress } = await this.progressOf(due);

    return progress.state === 'proposed' &&
      progress.pullRequest.state === 'merged' &&
      progress.pullRequest.appliedAt !== null
      ? pattern.configChangeTaken(
          progress.pullRequest.url,
          progress.pullRequest.appliedAt,
        )
      : pattern;
  }

  private async changeJudgedEarly(
    pattern: Pattern,
    mergedAt: Date,
    now: Date,
  ): Promise<Pattern> {
    const beforeCount = pattern.recurrencesBetween(
      new Date(mergedAt.getTime() - CHANGE_VERDICT_WINDOW_MS),
      mergedAt,
    );
    const since = afterChangeOf(pattern, now);
    const afterCount = pattern.recurrencesBetween(since.from, since.to);

    if (pattern.awaitsTake || beforeCount === null || afterCount === null) {
      return pattern;
    }

    const [beforeRuns, settledRuns, reachingRuns] =
      await this.runCounts.atStation(
        pattern.searchedStation,
        earlyWindowsOf(mergedAt, since.from, now),
      );
    const verdict = earlyChangeVerdictOf(
      { count: beforeCount, runs: beforeRuns },
      { count: afterCount, settledRuns, reachingRuns },
      mergedAt,
      now,
    );

    return verdict ? pattern.changeJudged(verdict) : pattern;
  }

  // Insights' outcome of the change at the station decides harm; once the watch ends without one, whether any run at the station took the change.
  private async harmJudged(
    pattern: Pattern,
    mergedAt: Date,
    ends: Date,
    now: Date,
  ): Promise<Pattern> {
    const fix = pattern.searchFix;

    if (!fix) {
      return pattern;
    }

    const outcome = await this.outcomes.atStation({
      workspaceId: pattern.workspaceId,
      stationId: pattern.searchedStation,
      pullRequest: fix.pullRequest,
    });
    const ended = now.getTime() >= ends.getTime();
    const take = pattern.takeBy(ends);

    // Insights measures only once a run took the change, whatever Spotlight saw.
    if (ended && outcome.kind === 'unseen' && take === 'not-seen') {
      return this.untakenLeft(
        pattern.changeJudged(untakenVerdictOf(take, now, true)),
        now,
      );
    }

    const ranAfter =
      ended && outcome.kind === 'unseen'
        ? ((
            await this.runCounts.atStation(pattern.searchedStation, [
              take === 'not-known'
                ? { from: mergedAt, to: ends }
                : afterChangeOf(pattern, ends),
            ])
          )[0] ?? 0) > 0
        : true;
    const verdict = harmVerdictOf(outcome, now, { ended, ranAfter });

    return verdict ? pattern.changeJudged(verdict) : pattern;
  }

  // A usage pattern's signal is read on each run as it ends, with no correction to wait for. A cut read of the runs since the station took the change slides, which an always-valid bound does not allow.
  private async usageJudgedEarly(
    pattern: Pattern,
    mergedAt: Date,
    now: Date,
  ): Promise<Pattern> {
    const read = await this.usageRecurrences(pattern, mergedAt, now);

    if (!read) {
      return pattern;
    }

    const verdict = read.cut
      ? null
      : earlyChangeVerdictOf(
          read.before,
          {
            count: read.after.count,
            settledRuns: read.after.runs,
            reachingRuns: read.after.runs,
          },
          mergedAt,
          now,
        );

    return verdict ? read.pattern.changeJudged(verdict) : read.pattern;
  }

  // How many of the station's runs showed a usage pattern's per-run signal, the one a replay gate scores, before the merge and since the station took the change; null when it has none.
  // The window before is kept on the pattern as read on the most runs, and read no more once digests from before the merge are being purged.
  private async usageRecurrences(
    pattern: Pattern,
    mergedAt: Date,
    until: Date,
  ): Promise<{
    readonly pattern: Pattern;
    readonly before: Recurrences;
    readonly after: Recurrences;
    readonly cut: boolean;
  } | null> {
    const definition = patternSignalOf(pattern);

    if (!definition.observable) {
      return null;
    }

    const known = pattern.searchFix?.before;
    // Once digests from before the merge are being purged, a read of that window only shrinks.
    const purging =
      known !== undefined &&
      this.clock.now().getTime() >=
        mergedAt.getTime() + RUN_DIGEST_RETENTION_MS - CHANGE_VERDICT_WINDOW_MS;
    const after = afterChangeOf(pattern, until);
    const read = await this.signals.recurrencesAtStation(
      {
        workspaceId: pattern.workspaceId,
        teamId: pattern.teamId,
        stationId: pattern.searchedStation,
      },
      definition.signal,
      purging
        ? [after]
        : [
            {
              from: new Date(mergedAt.getTime() - CHANGE_VERDICT_WINDOW_MS),
              to: mergedAt,
            },
            after,
          ],
    );
    const earlier = purging ? undefined : firstOf(read);
    const kept = earlier
      ? pattern.changeBaselineRead({ count: earlier.count, runs: earlier.runs })
      : pattern;
    const baseline = kept.searchFix?.before;
    const since = itemAt(read, read.length - 1);

    return baseline && since
      ? {
          pattern: kept,
          before: baseline,
          after: { count: since.count, runs: since.runs },
          cut: since.cut,
        }
      : null;
  }

  // The revert of a task's fix that the corrections recorded before Spotlight followed reverts through, or while no one heard it.
  private async fixRevertedEarlier(pattern: Pattern): Promise<Pattern> {
    const taskId =
      pattern.state === 'fixing' || pattern.state === 'resolved'
        ? pattern.fixedIn
        : pattern.cameBackAfter;
    const recorded =
      taskId && (await this.lastRevertIn(pattern.workspaceId, taskId));

    if (!recorded) {
      return pattern;
    }

    const { revert, task } = recorded;
    const now = this.clock.now();

    // Its fix is a later one: only the files whose config it checks can still be those of the reverted one, and GitHub is asked for them no longer than after any merge.
    if (
      pattern.fixedAfter(revert) &&
      (!pattern.checksConfigFix ||
        (pattern.fixingSince !== null &&
          isPastAskingFor(pattern.fixingSince, now)))
    ) {
      return pattern;
    }

    // GitHub is not asked for files that change nothing.
    if (pattern.leavesRecordedRevert(task, revert, now)) {
      return pattern;
    }

    return pattern.taskFixReverted(
      revert,
      task,
      now,
      await this.configFilesLanded(pattern, task, revert, now),
    );
  }

  // Another writer that was first is no fault: the next sweep looks at it again.
  private async unlessChanged(
    pattern: Pattern,
    change: () => Promise<void>,
  ): Promise<void> {
    try {
      await change();
    } catch (error) {
      if (
        !(error instanceof PatternVersionConflictError) &&
        !(error instanceof TaskGroupingVersionConflictError)
      ) {
        throw error;
      }

      this.logger.info(
        { patternId: pattern.id.value },
        'Another writer changed a pattern first; the next sweep follows it through',
      );
    }
  }

  // Every pattern filed to the task follows it: linked patterns are filed together, and each settles by its own rule.
  private changed(
    taskId: TaskId,
    change: (pattern: Pattern, now: Date) => Pattern,
  ): Promise<void> {
    return this.transaction.inTransaction(async () =>
      this.eachChanged(() => this.goingWith(taskId), change),
    );
  }

  // As changed, with the patterns that a revert of the task's fix sent back to the team, and those that came back after it.
  private changedWithReverted(
    workspaceId: WorkspaceId,
    task: FixTask,
    change: (pattern: Pattern, now: Date) => Pattern,
  ): Promise<void> {
    return this.transaction.inTransaction(async () =>
      this.eachChanged(
        async () => [
          ...(await this.goingWith(task.id)),
          ...(await this.revertedOf(workspaceId, task)),
          ...(await this.patterns.cameBackAfter(task.id)),
        ],
        change,
      ),
    );
  }

  private async goingWith(taskId: TaskId): Promise<Pattern[]> {
    return [
      ...(await this.patterns.allFixedIn(taskId)),
      ...(await this.patterns.allClosedIn(taskId)),
    ];
  }

  // Locked in one order before they are read to be changed: a sorting of their line changes several at once too, and neither may wait for the other.
  private async eachChanged(
    read: () => Promise<readonly Pattern[]>,
    change: (pattern: Pattern, now: Date) => Pattern,
  ): Promise<void> {
    await this.patterns.lock((await read()).map((each) => each.id));

    const now = this.clock.now();

    for (const pattern of await read()) {
      const next = change(pattern, now);

      if (next !== pattern) {
        await this.patterns.save(next);
      }
    }
  }
}
