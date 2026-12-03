import {
  Pattern,
  type PatternEvidence,
  type PatternMember,
} from '@maintenance/domain/aggregates/pattern.aggregate';
import { PatternVersionConflictError } from '@maintenance/domain/exceptions/pattern-version-conflict.error';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { HistoryCheck } from '@maintenance/domain/value-objects/history-check';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { PatternRoute } from '@maintenance/domain/value-objects/pattern-route';
import type { PatternSource } from '@maintenance/domain/value-objects/pattern-source';
import type { UsageSettlingProgress } from '@maintenance/domain/value-objects/usage-settling';
import {
  findingColumnOf,
  findingOfColumn,
} from '@maintenance/infrastructure/persistence/drizzle/mappers/usage-finding.mapper';
import {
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
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { SearchWords } from '@shared-kernel/domain/value-objects/search-words.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import {
  and,
  desc,
  eq,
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
type MemberRow = typeof patternMember.$inferSelect;

const inconsistent = (reason: string): InconsistentStateError =>
  new InconsistentStateError('pattern', reason);

const routeOf = (row: Row): PatternRoute | null => {
  switch (row.routeKind) {
    case null:
      return null;
    case 'task':
      if (!nonEmpty(row.routeTaskId)) {
        throw inconsistent('is routed to a task it does not name');
      }
      return { kind: 'task', taskId: TaskId.of(row.routeTaskId) };
    case 'search':
      return { kind: 'search' };
    case 'memory':
      if (!nonEmpty(row.routeMemoryId)) {
        throw inconsistent('is routed to a memory it does not name');
      }
      return { kind: 'memory', memoryId: row.routeMemoryId };
    case 'team':
      return { kind: 'team' };
    case 'config':
      if (!nonEmpty(row.routeBy)) {
        throw inconsistent('was fixed by hand by no one it names');
      }
      return { kind: 'config', by: UserId.of(row.routeBy) };
    case 'memory-change':
      if (!nonEmpty(row.routeMemoryId) || !nonEmpty(row.routeUpkeepId)) {
        throw inconsistent(
          'is routed to a memory change it does not name, or of a memory it does not name',
        );
      }
      return {
        kind: 'memory-change',
        memoryId: row.routeMemoryId,
        upkeepId: row.routeUpkeepId,
      };
  }
};

const memberOf = (row: MemberRow): PatternMember => ({
  correctionId: CorrectionId.of(row.correctionId),
  taskId: TaskId.of(row.taskId),
  stationId: StationId.of(row.stationId),
  at: row.at,
});

const historyCheckOf = (row: Row): HistoryCheck | null =>
  nonEmpty(row.checkCommand) && row.checkedAt && row.checkResults
    ? HistoryCheck.of({
        command: row.checkCommand,
        at: row.checkedAt,
        results: row.checkResults.map((each) => ({
          correctionId: CorrectionId.of(each.correctionId),
          outcome: each.outcome,
          paths: each.paths,
          pathsOmitted: each.pathsOmitted,
        })),
        commits: row.checkCommits ?? [],
      })
    : null;

const settlingOf = (row: Row): UsageSettlingProgress | null => {
  if (
    row.settlingRuns === null &&
    row.settlingTasks === null &&
    row.settlingWaitingFor === null
  ) {
    return null;
  }

  if (row.settlingRuns === null || row.settlingWaitingFor === null) {
    throw inconsistent('keeps half of how far its fix settled');
  }

  return {
    runs: row.settlingRuns,
    tasks: row.settlingTasks,
    waitingFor: row.settlingWaitingFor,
  };
};

const evidenceOf = (
  row: Row,
  members: readonly MemberRow[],
): PatternEvidence => {
  if (row.source === 'corrections') {
    if (
      row.detector !== null ||
      row.stationId !== null ||
      row.finding !== null ||
      row.settlingRuns !== null ||
      row.settlingTasks !== null ||
      row.settlingWaitingFor !== null
    ) {
      throw inconsistent('comes from corrections and carries a usage finding');
    }

    return {
      source: 'corrections',
      members: members.map(memberOf),
      historyCheck: historyCheckOf(row),
      concerns: row.concerns ?? 'change',
    };
  }

  if (!row.detector || !nonEmpty(row.stationId) || !row.finding) {
    throw inconsistent('comes from usage without its whole finding');
  }

  if (members.length > 0 || row.checkCommand !== null) {
    throw inconsistent('comes from usage and carries corrections');
  }

  return {
    source: 'usage',
    detector: row.detector,
    stationId: StationId.of(row.stationId),
    settling: settlingOf(row),
    finding: findingOfColumn({
      detector: row.detector,
      stationId: row.stationId,
      summary: row.summary,
      finding: row.finding,
    }),
  };
};

const patternOf = (row: Row, members: readonly MemberRow[]): Pattern =>
  Pattern.rehydrate({
    id: PatternId.of(row.id),
    workspaceId: WorkspaceId.of(row.workspaceId),
    teamId: TeamId.of(row.teamId),
    lineId: LineId.of(row.lineId),
    key: row.key,
    summary: row.summary,
    type: row.type,
    evidence: evidenceOf(row, members),
    state: row.state,
    route: routeOf(row),
    surfacedAt: row.surfacedAt,
    fixingSince: row.fixingSince,
    searchClaimedAt: row.searchClaimedAt,
    searchEnd:
      row.searchEndedAt !== null && nonEmpty(row.searchEndReason)
        ? {
            at: row.searchEndedAt,
            reason: row.searchEndReason,
            waitsFor: row.searchEndForCanary ? 'canary' : 'team',
          }
        : null,
    searchRefusal:
      row.searchRefusedAt !== null && nonEmpty(row.searchRefusalReason)
        ? { at: row.searchRefusedAt, reason: row.searchRefusalReason }
        : null,
    configFix:
      row.configFixMergedAt === null
        ? null
        : {
            mergedAt: row.configFixMergedAt,
            files: row.configFixFiles,
            unappliedAt: row.configFixUnappliedAt,
            unappliedParts: row.configFixUnappliedParts,
          },
    fixRevert:
      row.fixRevertedAt === null
        ? null
        : {
            at: row.fixRevertedAt,
            by: nonEmpty(row.fixRevertedBy)
              ? PullRequestUrl.of(row.fixRevertedBy)
              : null,
            reason: row.fixRevertReason,
            fix: nonEmpty(row.fixRevertedPullRequest)
              ? PullRequestUrl.of(row.fixRevertedPullRequest)
              : null,
          },
    searchFix:
      nonEmpty(row.searchFixPullRequest) && row.searchFixMergedAt !== null
        ? {
            pullRequest: PullRequestUrl.of(row.searchFixPullRequest),
            mergedAt: row.searchFixMergedAt,
            verdict: row.searchFixVerdict && {
              ...row.searchFixVerdict,
              at: new Date(row.searchFixVerdict.at),
            },
          }
        : null,
    fixProofs: row.fixProofs.map((each) => ({
      pullRequest: each.pullRequest,
      head: each.head,
      proof: {
        kind: each.kind,
        tally: each.tally,
        checkedCommit: each.checkedCommit,
        changesConfig: each.changesConfig,
      },
      at: new Date(each.at),
    })),
    dismissal:
      row.dismissedAt && row.dismissedUntil
        ? {
            by: nonEmpty(row.dismissedBy) ? UserId.of(row.dismissedBy) : null,
            at: row.dismissedAt,
            until: row.dismissedUntil,
          }
        : null,
    history: {
      filed: row.filedCount,
      merged: row.mergedCount,
      closed: row.closedCount,
      dismissed: row.dismissedCount,
    },
    version: row.version,
  });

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
    routeTaskId: route?.kind === 'task' ? route.taskId.value : null,
    routeMemoryId:
      route?.kind === 'memory' || route?.kind === 'memory-change'
        ? route.memoryId
        : null,
    routeUpkeepId: route?.kind === 'memory-change' ? route.upkeepId : null,
    routeBy: route?.kind === 'config' ? route.by.value : null,
    surfacedAt: written.surfacedAt,
    fixingSince: written.fixingSince,
    searchClaimedAt: written.searchClaimedAt,
    searchEndedAt: written.searchEnd?.at ?? null,
    searchEndReason: written.searchEnd?.reason ?? null,
    searchEndForCanary: written.searchEnd?.waitsFor === 'canary',
    searchRefusedAt: written.searchRefusal?.at ?? null,
    searchRefusalReason: written.searchRefusal?.reason ?? null,
    configFixMergedAt: written.configFix?.mergedAt ?? null,
    configFixFiles: written.configFix?.files
      ? [...written.configFix.files]
      : null,
    configFixUnappliedAt: written.configFix?.unappliedAt ?? null,
    fixRevertedAt: written.fixRevert?.at ?? null,
    fixRevertedBy: written.fixRevert?.by?.value ?? null,
    fixRevertReason: written.fixRevert?.reason ?? null,
    fixRevertedPullRequest: written.fixRevert?.fix?.value ?? null,
    configFixUnappliedParts: written.configFix?.unappliedParts
      ? [...written.configFix.unappliedParts]
      : null,
    searchFixPullRequest: written.searchFix?.pullRequest.value ?? null,
    searchFixMergedAt: written.searchFix?.mergedAt ?? null,
    searchFixVerdict: written.searchFix?.verdict
      ? {
          ...written.searchFix.verdict,
          at: written.searchFix.verdict.at.toISOString(),
        }
      : null,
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
    filedCount: written.history.filed,
    mergedCount: written.history.merged,
    closedCount: written.history.closed,
    dismissedCount: written.history.dismissed,
  };
};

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
  ) {}

  async find(id: PatternId): Promise<Pattern | null> {
    return firstOf(await this.where(eq(pattern.id, id.value))) ?? null;
  }

  ofLine(lineId: LineId): Promise<Pattern[]> {
    return this.where(eq(pattern.lineId, lineId.value));
  }

  async ofLineLocked(lineId: LineId): Promise<Pattern[]> {
    const rows = await this.context.db
      .select()
      .from(pattern)
      .where(eq(pattern.lineId, lineId.value))
      .orderBy(pattern.id)
      .for('update');

    return this.withMembers(rows);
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
    return (
      firstOf(
        await this.where(
          and(
            eq(pattern.routeKind, 'task'),
            eq(pattern.routeTaskId, taskId.value),
          ),
        ),
      ) ?? null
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
    return this.where(eq(pattern.state, 'fixing'));
  }

  filedToTasks(): Promise<Pattern[]> {
    return this.where(
      and(eq(pattern.state, 'filed'), eq(pattern.routeKind, 'task')),
    );
  }

  followingSearches(
    mergedSince: Date,
    workspaceId: WorkspaceId,
  ): Promise<Pattern[]> {
    return this.where(
      and(
        eq(pattern.workspaceId, workspaceId.value),
        eq(pattern.routeKind, 'search'),
        or(
          eq(pattern.state, 'fixing'),
          and(
            eq(pattern.state, 'resolved'),
            gte(pattern.searchFixMergedAt, mergedSince),
          ),
        ),
      ),
    );
  }

  resolvedBySearch(mergedSince: Date): Promise<Pattern[]> {
    return this.where(
      and(
        eq(pattern.state, 'resolved'),
        eq(pattern.routeKind, 'search'),
        gte(pattern.searchFixMergedAt, mergedSince),
      ),
    );
  }

  awaitingChangeVerdict(): Promise<Pattern[]> {
    return this.where(
      and(
        isNotNull(pattern.searchFixPullRequest),
        isNull(pattern.searchFixVerdict),
      ),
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

    return this.withMembers(rows);
  }

  ofWorkspace(workspaceId: WorkspaceId): Promise<Pattern[]> {
    return this.where(eq(pattern.workspaceId, workspaceId.value));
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
        at: each.at,
      })),
    );
  }

  private async where(condition: SQL | undefined): Promise<Pattern[]> {
    const rows = await this.context.db.select().from(pattern).where(condition);

    return this.withMembers(rows);
  }

  private async withMembers(rows: readonly Row[]): Promise<Pattern[]> {
    if (rows.length === 0) {
      return [];
    }

    const members = await this.context.db
      .select()
      .from(patternMember)
      .where(
        inArray(
          patternMember.patternId,
          rows.map((each) => each.id),
        ),
      )
      .orderBy(patternMember.at);

    return rows.map((row) =>
      patternOf(
        row,
        members.filter((each) => each.patternId === row.id),
      ),
    );
  }
}
