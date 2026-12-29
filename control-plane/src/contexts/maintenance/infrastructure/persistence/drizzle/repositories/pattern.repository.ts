import type {
  Pattern,
  PatternEvidence,
} from '@maintenance/domain/aggregates/pattern.aggregate';
import { PatternVersionConflictError } from '@maintenance/domain/exceptions/pattern-version-conflict.error';
import type {
  PatternRepository,
  UnloadablePatterns,
} from '@maintenance/domain/repositories/pattern.repository';
import { leadFirst } from '@maintenance/domain/services/pattern-links';
import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { PatternSource } from '@maintenance/domain/value-objects/pattern-source';
import { toPattern } from '@maintenance/infrastructure/persistence/drizzle/mappers/pattern.mapper';
import { findingColumnOf } from '@maintenance/infrastructure/persistence/drizzle/mappers/usage-finding.mapper';
import {
  correction,
  pattern,
  patternMember,
} from '@maintenance/infrastructure/persistence/drizzle/schemas/maintenance.schema';
import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { holdsEachWord } from '@platform/persistence/drizzle/word-search';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import {
  LOGGER,
  type LoggerPort,
} from '@shared-kernel/application/ports/logger.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { SearchWords } from '@shared-kernel/domain/value-objects/search-words.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import {
  and,
  desc,
  eq,
  exists,
  getTableColumns,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  ne,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';

type Row = typeof pattern.$inferSelect;

const evidenceColumnsOf = (evidence: PatternEvidence) => {
  if (evidence.source === 'usage') {
    return {
      source: evidence.source,
      detector: evidence.detector,
      stationId: evidence.stationId.value,
      finding: findingColumnOf(evidence.finding),
      settlingRuns: evidence.settling?.runs ?? null,
      settlingTasks: evidence.settling?.tasks ?? null,
      settlingWaitingFor: evidence.settling?.waitingFor ?? null,
      checkCommand: null,
      checkedAt: null,
      checkResults: null,
      checkCommits: null,
    };
  }

  const check = evidence.historyCheck;

  return {
    source: evidence.source,
    detector: null,
    stationId: null,
    finding: null,
    settlingRuns: null,
    settlingTasks: null,
    settlingWaitingFor: null,
    checkCommand: check?.command ?? null,
    checkedAt: check?.at ?? null,
    checkResults:
      check?.results.map((each) => ({
        correctionId: each.correctionId.value,
        outcome: each.outcome,
        paths: [...each.paths],
        pathsOmitted: each.pathsOmitted,
      })) ?? null,
    checkCommits:
      check?.commits.map((each) => ({
        repository: each.repository,
        commit: each.commit,
      })) ?? null,
  };
};

const columnsOf = (written: Pattern) => {
  const route = written.route;

  return {
    workspaceId: written.workspaceId.value,
    teamId: written.teamId.value,
    lineId: written.lineId.value,
    key: written.key,
    summary: written.summary,
    type: written.type,
    concerns:
      written.evidence.source === 'corrections' ? written.concerns : null,
    ...evidenceColumnsOf(written.evidence),
    state: written.state,
    routeKind: route?.kind ?? null,
    // One that waits for the team after it came back keeps the task of its fix in the same way.
    // A dismissed pattern keeps the task whose pull requests closed without a route kind, so nothing reads it as filed there. An instance from before this drops the task when it saves the pattern: it then stays dismissed at a late merge, as before.
    routeTaskId:
      (written.fixedIn ?? written.closedTask ?? written.cameBackAfter)?.value ??
      null,
    routeMemoryId: route?.kind === 'memory' ? route.proposalId : null,
    routeRevisionId: route?.kind === 'memory-change' ? route.revisionId : null,
    routeRetirementId:
      route?.kind === 'memory-change' ? route.retirementId : null,
    surfacedAt: written.surfacedAt,
    fixingSince: written.fixingSince,
    searchClaimedAt: written.searchClaimedAt,
    searchEndedAt: written.searchEnd?.at ?? null,
    searchEndReason: written.searchEnd?.reason ?? null,
    searchEndForCanary: written.searchEnd?.waitsFor === 'canary',
    searchEndRetries: written.searchEnd?.waitsFor === 'retry',
    searchEndComparedOn: written.searchEnd?.comparedOn ?? null,
    searchEndSeenTasks: written.searchEnd?.seenTasks ?? null,
    searchEndHandOver: written.searchEnd?.handOver
      ? {
          ...written.searchEnd.handOver,
          changes: written.searchEnd.handOver.changes.map((each) => ({
            ...each,
          })),
        }
      : null,
    searchRefusedAt: written.searchRefusal?.at ?? null,
    searchRefusalReason: written.searchRefusal?.reason ?? null,
    searchRefusalRetryAt: written.searchRefusal?.retryAt ?? null,
    searchFailedAt: written.searchFailedAt,
    configFixMergedAt: written.configFix?.mergedAt ?? null,
    configFixFiles: written.configFix?.files
      ? [...written.configFix.files]
      : null,
    configFixUnappliedAt: written.configFix?.unappliedAt ?? null,
    fixRevertedAt: written.fixRevert?.at ?? null,
    fixRevertedBy: written.fixRevert?.by?.value ?? null,
    fixRevertReason: written.fixRevert?.reason ?? null,
    fixRevertedPullRequest: written.fixRevert?.fix?.value ?? null,
    handedBackAt: written.handBack?.at ?? null,
    handedBackBy: written.handBack?.taskId.value ?? null,
    handBackReason: written.handBack?.reason ?? null,
    configFixUnappliedParts: written.configFix?.unappliedParts
      ? [...written.configFix.unappliedParts]
      : null,
    searchFixPullRequest: written.searchFix?.pullRequest.value ?? null,
    searchFixMergedAt: written.searchFix?.mergedAt ?? null,
    searchFixFingerprint: written.searchFix?.fingerprint ?? null,
    searchFixBasedOn: written.searchFix?.basedOn ?? null,
    searchFixTakenAt: written.searchFix?.takenAt ?? null,
    searchFixLiveSince: written.searchFix?.liveSince ?? null,
    searchFixBefore: written.searchFix?.before ?? null,
    searchFixVerdict: written.searchFix?.verdict
      ? {
          ...written.searchFix.verdict,
          at: written.searchFix.verdict.at.toISOString(),
        }
      : null,
    outsideChangeFingerprint: written.outsideChange?.fingerprint ?? null,
    outsideChangeBasedOn: written.outsideChange?.basedOn ?? null,
    outsideChangeLiveSince: written.outsideChange?.liveSince ?? null,
    outsideChangeUntil: written.outsideChange?.until ?? null,
    outsideChangePullRequest: written.outsideChange?.pullRequest?.value ?? null,
    outsideChangeSearchId: written.outsideChange?.searchId ?? null,
    canaryVerdict: written.canaryVerdict && {
      ...written.canaryVerdict,
      pullRequest: written.canaryVerdict.pullRequest.value,
      at: written.canaryVerdict.at.toISOString(),
    },
    searchBlock: written.searchBlock && {
      since: written.searchBlock.since.toISOString(),
      reason: written.searchBlock.reason,
    },
    searchPullRequest: written.searchPullRequest?.value ?? null,
    linkedTo: written.link?.to.value ?? null,
    linkReason: written.link?.reason ?? null,
    linkedAt: written.link?.at ?? null,
    separatedFrom: written.separatedFrom.map((each) => each.value),
    searchedWith: written.searchedWith?.value ?? null,
    searchedStation: written.keptSearchStation?.value ?? null,
    merges: written.merges.map((each) => ({
      summary: each.summary,
      reason: each.reason,
      at: each.at.toISOString(),
    })),
    fixProofs: written.fixProofs.map((each) => ({
      pullRequest: each.pullRequest,
      head: each.head,
      kind: each.proof.kind,
      tally: each.proof.tally,
      checkedCommit: each.proof.checkedCommit,
      changesConfig: each.proof.changesConfig,
      at: each.at.toISOString(),
    })),
    dismissedBy: written.dismissal?.by?.value ?? null,
    dismissedAt: written.dismissal?.at ?? null,
    dismissedUntil: written.dismissal?.until ?? null,
    dismissedReason: written.dismissal?.reason ?? null,
    filedCount: written.history.filed,
    mergedCount: written.history.merged,
    closedCount: written.history.closed,
    dismissedCount: written.history.dismissed,
  };
};

// Waiting for the team since a station search ended without a change for it, after since.
const searchEndedSince = (since: Date): SQL | undefined =>
  and(eq(pattern.state, 'surfaced'), gte(pattern.searchEndedAt, since));

const exampleOfTask = (taskId: TaskId): SQL => {
  const ofTask = JSON.stringify([{ taskId: taskId.value }]);

  return sql`(${pattern.finding} -> 'examples' @> ${ofTask}::jsonb or ${pattern.finding} -> 'namedTasks' @> ${ofTask}::jsonb)`;
};

@Injectable()
export class DrizzlePatternRepository implements PatternRepository {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
    @Inject(LOGGER)
    private readonly logger: LoggerPort,
  ) {}

  async find(id: PatternId): Promise<Pattern | null> {
    return firstOf(await this.where(eq(pattern.id, id.value))) ?? null;
  }

  ofLine(
    lineId: LineId,
    unloadable: UnloadablePatterns = 'fail',
  ): Promise<Pattern[]> {
    return this.where(eq(pattern.lineId, lineId.value), unloadable);
  }

  async ofLineLocked(
    lineId: LineId,
    unloadable: UnloadablePatterns = 'fail',
  ): Promise<Pattern[]> {
    return this.withMembers(await this.rowsLocked([lineId]), unloadable);
  }

  async lockLines(lineIds: readonly LineId[]): Promise<void> {
    await this.rowsLocked(lineIds);
  }

  // The lines before their patterns: a pattern that is added meanwhile has no row to lock yet.
  private async rowsLocked(lineIds: readonly LineId[]): Promise<Row[]> {
    const ids = [...new Set(lineIds.map((each) => each.value))].sort();

    for (const id of ids) {
      await this.context.db.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`line-patterns:${id}`}, 0))`,
      );
    }

    return this.context.db
      .select()
      .from(pattern)
      .where(inArray(pattern.lineId, ids))
      .orderBy(pattern.id)
      .for('update');
  }

  async lock(ids: readonly PatternId[]): Promise<void> {
    if (ids.length === 0) {
      return;
    }

    await this.context.db
      .select({ id: pattern.id })
      .from(pattern)
      .where(
        inArray(
          pattern.id,
          ids.map((each) => each.value),
        ),
      )
      .orderBy(pattern.id)
      .for('update');
  }

  async withKey(
    lineId: LineId,
    source: PatternSource,
    key: string,
  ): Promise<Pattern | null> {
    return (
      firstOf(
        await this.where(
          and(
            eq(pattern.lineId, lineId.value),
            eq(pattern.source, source),
            eq(pattern.key, key),
          ),
        ),
      ) ?? null
    );
  }

  async fixedIn(taskId: TaskId): Promise<Pattern | null> {
    return firstOf(await this.allFixedIn(taskId)) ?? null;
  }

  async allFixedIn(taskId: TaskId): Promise<Pattern[]> {
    return leadFirst(
      await this.where(
        and(
          eq(pattern.routeKind, 'task'),
          eq(pattern.routeTaskId, taskId.value),
        ),
      ),
    );
  }

  allClosedIn(taskId: TaskId): Promise<Pattern[]> {
    return this.where(
      and(
        eq(pattern.state, 'dismissed'),
        eq(pattern.routeTaskId, taskId.value),
      ),
    );
  }

  revertedIn(
    workspaceId: WorkspaceId,
    pullRequests: readonly PullRequestUrl[],
  ): Promise<Pattern[]> {
    return this.where(
      and(
        eq(pattern.workspaceId, workspaceId.value),
        eq(pattern.state, 'surfaced'),
        inArray(
          pattern.fixRevertedPullRequest,
          pullRequests.map((each) => each.value),
        ),
      ),
    );
  }

  waitingAfterReverts(): Promise<Pattern[]> {
    return this.where(
      and(
        eq(pattern.state, 'surfaced'),
        isNotNull(pattern.fixRevertedPullRequest),
      ),
      'skip',
    );
  }

  cameBackAfter(taskId: TaskId): Promise<Pattern[]> {
    return this.where(
      and(eq(pattern.state, 'surfaced'), eq(pattern.routeTaskId, taskId.value)),
    );
  }

  fixedInRevertedTasks(since: Date): Promise<Pattern[]> {
    return this.where(
      and(
        or(
          and(
            eq(pattern.state, 'resolved'),
            eq(pattern.routeKind, 'task'),
            gt(pattern.fixingSince, since),
          ),
          and(eq(pattern.state, 'surfaced'), gt(pattern.surfacedAt, since)),
        ),
        // The time of the correction can lie before the fix, so it says nothing: it is that of the last update of the pull request.
        exists(
          this.context.db
            .select({ id: correction.id })
            .from(correction)
            .where(
              and(
                eq(correction.taskId, pattern.routeTaskId),
                eq(correction.source, 'revert'),
                or(
                  isNull(correction.outsideCause),
                  ne(correction.outsideCause, 'retracted'),
                ),
              ),
            ),
        ),
      ),
      'skip',
    );
  }

  async withTask(taskId: TaskId): Promise<Pattern[]> {
    const ids = await this.context.db
      .selectDistinct({ id: patternMember.patternId })
      .from(patternMember)
      .where(eq(patternMember.taskId, taskId.value));
    const members =
      ids.length === 0
        ? undefined
        : inArray(
            pattern.id,
            ids.map((each) => each.id),
          );

    return this.where(or(members, exampleOfTask(taskId)));
  }

  fixing(): Promise<Pattern[]> {
    return this.where(eq(pattern.state, 'fixing'), 'skip');
  }

  filedToTasks(): Promise<Pattern[]> {
    return this.where(
      and(eq(pattern.state, 'filed'), eq(pattern.routeKind, 'task')),
      'skip',
    );
  }

  closedInTasks(now: Date): Promise<Pattern[]> {
    return this.where(
      and(
        eq(pattern.state, 'dismissed'),
        isNotNull(pattern.routeTaskId),
        gt(pattern.dismissedUntil, now),
      ),
      'skip',
    );
  }

  followingSearches(
    mergedSince: Date,
    workspaceId: WorkspaceId,
  ): Promise<Pattern[]> {
    return this.where(
      and(
        eq(pattern.workspaceId, workspaceId.value),
        or(
          and(
            eq(pattern.routeKind, 'search'),
            or(
              eq(pattern.state, 'fixing'),
              and(
                eq(pattern.state, 'resolved'),
                gte(pattern.searchFixMergedAt, mergedSince),
              ),
            ),
          ),
          searchEndedSince(mergedSince),
        ),
      ),
      'skip',
    );
  }

  afterEndedSearches(endedSince: Date): Promise<Pattern[]> {
    return this.where(searchEndedSince(endedSince), 'skip');
  }

  resolvedBySearch(mergedSince: Date): Promise<Pattern[]> {
    return this.where(
      and(
        eq(pattern.state, 'resolved'),
        eq(pattern.routeKind, 'search'),
        gte(pattern.searchFixMergedAt, mergedSince),
      ),
      'skip',
    );
  }

  awaitingChangeVerdict(): Promise<Pattern[]> {
    return this.where(
      and(
        isNotNull(pattern.searchFixPullRequest),
        isNull(pattern.searchFixVerdict),
      ),
      'skip',
    );
  }

  ofTeam(teamId: TeamId): Promise<Pattern[]> {
    return this.where(eq(pattern.teamId, teamId.value));
  }

  async listedMatching(
    teamId: TeamId,
    workspaceId: WorkspaceId,
    search: SearchWords,
    limit: number,
  ): Promise<Pattern[]> {
    // Pattern.lastSeenAt: the latest correction, or the end of the usage finding.
    const lastSeenAt = sql`coalesce(
      (select max(${patternMember.at}) from ${patternMember}
        where ${patternMember.patternId} = ${pattern.id}),
      (${pattern.finding} ->> 'to')::timestamptz
    )`;
    const rows = await this.context.db
      .select()
      .from(pattern)
      .where(
        and(
          eq(pattern.teamId, teamId.value),
          eq(pattern.workspaceId, workspaceId.value),
          // Pattern.isListed
          ne(pattern.state, 'watching'),
          holdsEachWord(search, [pattern.summary]),
        ),
      )
      .orderBy(desc(lastSeenAt), pattern.id)
      .limit(limit);

    return this.withMembers(rows, 'skip');
  }

  ofWorkspace(
    workspaceId: WorkspaceId,
    unloadable: UnloadablePatterns = 'fail',
  ): Promise<Pattern[]> {
    return this.where(eq(pattern.workspaceId, workspaceId.value), unloadable);
  }

  async add(added: Pattern): Promise<void> {
    await this.context.inTransaction(async () => {
      const written = await this.context.db
        .insert(pattern)
        .values({
          id: added.id.value,
          ...columnsOf(added),
          version: added.version,
        })
        .onConflictDoNothing()
        .returning({ id: pattern.id });

      if (written.length === 0) {
        throw new PatternVersionConflictError();
      }

      await this.membersReplaced(added);
      await this.events.dispatch(added.pullEvents());
    });
  }

  async save(saved: Pattern): Promise<void> {
    if (saved.isWithdrawn) {
      await this.removed(saved);
      return;
    }

    await this.context.inTransaction(async () => {
      const written = await this.context.db
        .update(pattern)
        .set({ ...columnsOf(saved), version: saved.version + 1 })
        .where(
          and(
            eq(pattern.id, saved.id.value),
            eq(pattern.version, saved.version),
          ),
        )
        .returning({ id: pattern.id });

      if (written.length === 0) {
        throw new PatternVersionConflictError();
      }

      await this.membersReplaced(saved);
      await this.events.dispatch(saved.pullEvents());
    });
  }

  private async removed(removed: Pattern): Promise<void> {
    await this.context.inTransaction(async () => {
      const gone = await this.context.db
        .delete(pattern)
        .where(
          and(
            eq(pattern.id, removed.id.value),
            eq(pattern.version, removed.version),
          ),
        )
        .returning({ id: pattern.id });

      if (gone.length === 0) {
        throw new PatternVersionConflictError();
      }

      await this.context.db
        .delete(patternMember)
        .where(eq(patternMember.patternId, removed.id.value));
      await this.events.dispatch(removed.pullEvents());
    });
  }

  private async membersReplaced(replaced: Pattern): Promise<void> {
    await this.context.db
      .delete(patternMember)
      .where(eq(patternMember.patternId, replaced.id.value));

    if (replaced.members.length === 0) {
      return;
    }

    await this.context.db.insert(patternMember).values(
      replaced.members.map((each) => ({
        patternId: replaced.id.value,
        correctionId: each.correctionId.value,
        taskId: each.taskId.value,
        stationId: each.stationId.value,
        byAgent: each.by === 'agent',
        at: each.at,
      })),
    );
  }

  private async where(
    condition: SQL | undefined,
    unloadable: UnloadablePatterns = 'fail',
  ): Promise<Pattern[]> {
    const rows = await this.context.db.select().from(pattern).where(condition);

    return this.withMembers(rows, unloadable);
  }

  private async withMembers(
    rows: readonly Row[],
    unloadable: UnloadablePatterns = 'fail',
  ): Promise<Pattern[]> {
    if (rows.length === 0) {
      return [];
    }

    const members = await this.context.db
      .select({
        ...getTableColumns(patternMember),
        revert: sql<boolean>`${correction.id} is not null`,
      })
      .from(patternMember)
      .leftJoin(
        correction,
        and(
          eq(correction.id, patternMember.correctionId),
          eq(correction.source, 'revert'),
        ),
      )
      .where(
        inArray(
          patternMember.patternId,
          rows.map((each) => each.id),
        ),
      )
      .orderBy(patternMember.at);

    return rows.flatMap((row) => {
      try {
        return [
          toPattern(
            row,
            members.filter((each) => each.patternId === row.id),
          ),
        ];
      } catch (error) {
        if (
          unloadable === 'fail' ||
          !(error instanceof InconsistentStateError)
        ) {
          throw error;
        }

        this.logger.warn(
          { patternId: row.id, lineId: row.lineId, reason: error.message },
          `Skipped stored pattern ${row.id}, which does not load`,
        );
        return [];
      }
    });
  }
}
