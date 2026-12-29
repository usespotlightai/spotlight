import {
  Pattern,
  type PatternEvidence,
  type PatternFixProof,
  type PatternMember,
  type PatternStage,
  type SearchEndWaitsFor,
} from '@maintenance/domain/aggregates/pattern.aggregate';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { HistoryCheck } from '@maintenance/domain/value-objects/history-check';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { PatternRoute } from '@maintenance/domain/value-objects/pattern-route';
import type { UsageSettlingProgress } from '@maintenance/domain/value-objects/usage-settling';
import { findingOfColumn } from '@maintenance/infrastructure/persistence/drizzle/mappers/usage-finding.mapper';
import type {
  pattern,
  patternMember,
} from '@maintenance/infrastructure/persistence/drizzle/schemas/maintenance.schema';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

type Row = typeof pattern.$inferSelect;
// With whether its correction is a revert, which the correction itself keeps.
type MemberRow = typeof patternMember.$inferSelect & {
  readonly revert: boolean;
};

const inconsistent = (reason: string): InconsistentStateError =>
  new InconsistentStateError('pattern', reason);

const CONFIG_FIX_OUT_OF_PLACE =
  'checks a config fix while it is not fixing by a task, or keeps an unapplied one while it does not wait for the team';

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
      return { kind: 'memory', proposalId: row.routeMemoryId };
    case 'team':
      return { kind: 'team' };
    case 'memory-change':
      if (!nonEmpty(row.routeRevisionId) || !nonEmpty(row.routeRetirementId)) {
        throw inconsistent(
          'is routed to a memory retirement it does not name, or of a memory it does not name',
        );
      }
      return {
        kind: 'memory-change',
        revisionId: row.routeRevisionId,
        retirementId: row.routeRetirementId,
      };
  }
};

const memberOf = (row: MemberRow): PatternMember => ({
  correctionId: CorrectionId.of(row.correctionId),
  taskId: TaskId.of(row.taskId),
  stationId: StationId.of(row.stationId),
  at: row.at,
  by: row.byAgent ? 'agent' : 'person',
  revert: row.revert,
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

const fixProofsOf = (row: Row): readonly PatternFixProof[] => {
  if (
    new Set(row.fixProofs.map((each) => each.pullRequest)).size !==
    row.fixProofs.length
  ) {
    throw inconsistent('keeps more than one verdict on a pull request');
  }

  return row.fixProofs.map((each) => ({
    pullRequest: each.pullRequest,
    head: each.head,
    proof: {
      kind: each.kind,
      tally: each.tally,
      checkedCommit: each.checkedCommit,
      changesConfig: each.changesConfig,
    },
    at: new Date(each.at),
  }));
};

const waitsForOf = (row: Row): SearchEndWaitsFor => {
  if (row.searchEndForCanary) {
    return 'canary';
  }

  if (row.searchEndRetries) {
    return 'retry';
  }

  // A search that ended without a change leaves none on the pattern.
  if (!nonEmpty(row.searchFixPullRequest)) {
    return 'team';
  }

  return row.searchFixTakenAt === null ? 'apply' : 'applied';
};

const stageOf = (row: Row): PatternStage => {
  const searchEnd =
    row.searchEndedAt !== null && nonEmpty(row.searchEndReason)
      ? {
          at: row.searchEndedAt,
          reason: row.searchEndReason,
          waitsFor: waitsForOf(row),
          comparedOn: row.searchEndComparedOn,
          seenTasks: row.searchEndSeenTasks,
          handOver: row.searchEndHandOver && {
            ...row.searchEndHandOver,
            changes: row.searchEndHandOver.changes.map((each) => ({ ...each })),
          },
        }
      : null;
  const searchRefusal =
    row.searchRefusedAt !== null &&
    row.searchRefusalRetryAt !== null &&
    nonEmpty(row.searchRefusalReason)
      ? {
          at: row.searchRefusedAt,
          reason: row.searchRefusalReason,
          retryAt: row.searchRefusalRetryAt,
        }
      : null;
  const fixRevert =
    row.fixRevertedAt !== null
      ? {
          at: row.fixRevertedAt,
          // A pattern sent back while the time of the revert was not known, as every one before Spotlight kept that, has the time it went back in both columns.
          madeAt:
            row.fixRevertedAt.getTime() === row.surfacedAt?.getTime()
              ? null
              : row.fixRevertedAt,
          by: nonEmpty(row.fixRevertedBy)
            ? PullRequestUrl.of(row.fixRevertedBy)
            : null,
          reason: row.fixRevertReason,
          fix: nonEmpty(row.fixRevertedPullRequest)
            ? PullRequestUrl.of(row.fixRevertedPullRequest)
            : null,
        }
      : null;
  const handBack =
    row.handedBackAt !== null &&
    nonEmpty(row.handedBackBy) &&
    nonEmpty(row.handBackReason)
      ? {
          at: row.handedBackAt,
          taskId: TaskId.of(row.handedBackBy),
          reason: row.handBackReason,
        }
      : null;
  const dismissal =
    row.dismissedAt && row.dismissedUntil
      ? {
          by: nonEmpty(row.dismissedBy) ? UserId.of(row.dismissedBy) : null,
          at: row.dismissedAt,
          until: row.dismissedUntil,
          reason: row.dismissedReason,
        }
      : null;
  const mergedAt = row.configFixMergedAt;
  const unappliedAt = row.configFixUnappliedAt;
  const files = row.configFixFiles;
  const unappliedParts = row.configFixUnappliedParts;

  if (row.state !== 'dismissed' && dismissal !== null) {
    throw inconsistent(
      'is dismissed without a dismissal, or the other way round',
    );
  }

  if (row.searchClaimedAt !== null && row.state !== 'surfaced') {
    throw inconsistent(
      'holds a station search claim while it does not wait for the team',
    );
  }

  if (searchEnd !== null && row.state !== 'surfaced') {
    throw inconsistent(
      'keeps how its station search ended while it does not wait for the team, or is not about a station config',
    );
  }

  if (searchRefusal !== null && row.state !== 'surfaced') {
    throw inconsistent(
      'keeps why a station refused its search while it does not wait for the team, or is not about a station config',
    );
  }

  if (
    mergedAt !== null &&
    (unappliedAt === null ? row.state !== 'fixing' : row.state !== 'surfaced')
  ) {
    throw inconsistent(CONFIG_FIX_OUT_OF_PLACE);
  }

  if (files !== null && mergedAt === null) {
    throw inconsistent('keeps the files of a config fix it does not have');
  }

  if (unappliedParts !== null && (unappliedAt === null || files === null)) {
    throw inconsistent(
      'keeps a config fix without the files it changed, or names the parts the runs did not take without its files',
    );
  }

  if (fixRevert !== null && row.state !== 'surfaced') {
    throw inconsistent(
      'keeps how its fix was reverted while it does not wait for the team, or does not go to a task',
    );
  }

  if (handBack !== null && row.state !== 'surfaced') {
    throw inconsistent(
      'keeps why its task was handed back while it does not wait for the team',
    );
  }

  const route = routeOf(row);
  const { surfacedAt, fixingSince } = row;
  const fixProofs = fixProofsOf(row);

  if (
    fixProofs.length > 0 &&
    ((row.state !== 'filed' && row.state !== 'fixing') ||
      route?.kind !== 'task')
  ) {
    throw inconsistent('keeps a verdict on its fix while no task fixes it');
  }

  if (
    route !== null &&
    row.state !== 'filed' &&
    row.state !== 'fixing' &&
    row.state !== 'resolved'
  ) {
    throw inconsistent(
      'goes somewhere while it is not filed, fixed or resolved',
    );
  }

  if (
    fixingSince !== null &&
    row.state !== 'fixing' &&
    row.state !== 'resolved'
  ) {
    throw inconsistent('is being fixed since a time while it is not fixed');
  }

  if (row.state === 'watching' && surfacedAt !== null) {
    throw inconsistent('surfaced while it still watches');
  }

  const surfacedAtOf = (): Date => {
    if (surfacedAt === null) {
      throw inconsistent('went past waiting for the team without surfacing');
    }

    return surfacedAt;
  };

  const fixedOf = () => {
    if (route === null) {
      throw inconsistent('is being fixed without saying where');
    }

    if (fixingSince === null) {
      throw inconsistent('is being fixed since no time');
    }

    return { surfacedAt: surfacedAtOf(), route, fixingSince };
  };

  switch (row.state) {
    case 'surfaced':
      return {
        kind: row.state,
        surfacedAt: surfacedAtOf(),
        searchClaimedAt: row.searchClaimedAt,
        searchEnd,
        searchRefusal,
        searchFailedAt: row.searchFailedAt,
        configFix:
          mergedAt === null || unappliedAt === null
            ? null
            : files === null
              ? { mergedAt, files, unappliedAt, unappliedParts: null }
              : { mergedAt, files, unappliedAt, unappliedParts },
        fixRevert,
        handBack,
        // Kept without a route kind, since it goes nowhere while it waits for the team.
        cameBackAfter: nonEmpty(row.routeTaskId)
          ? TaskId.of(row.routeTaskId)
          : null,
      };
    case 'fixing': {
      if (route?.kind === 'search' && fixingSince === null) {
        if (mergedAt !== null) {
          throw inconsistent(CONFIG_FIX_OUT_OF_PLACE);
        }

        return {
          kind: row.state,
          surfacedAt: surfacedAtOf(),
          route,
          fixingSince,
          configFix: null,
        };
      }

      const fixed = fixedOf();
      const { route: fixedBy } = fixed;

      const configFix =
        mergedAt === null
          ? null
          : { mergedAt, files, unappliedAt: null, unappliedParts: null };

      if (fixedBy.kind === 'task') {
        return {
          kind: row.state,
          ...fixed,
          route: fixedBy,
          fixProofs,
          configFix,
        };
      }

      if (fixedBy.kind === 'search') {
        return { kind: row.state, ...fixed, route: fixedBy, configFix };
      }

      if (mergedAt !== null) {
        throw inconsistent(CONFIG_FIX_OUT_OF_PLACE);
      }

      return { kind: row.state, ...fixed, route: fixedBy, configFix: null };
    }
    case 'resolved':
      return { kind: row.state, ...fixedOf() };
    case 'filed':
      if (route?.kind !== 'task') {
        throw inconsistent('is filed without its task');
      }

      return { kind: row.state, surfacedAt: surfacedAtOf(), route, fixProofs };
    case 'dismissed':
      if (dismissal === null) {
        throw inconsistent(
          'is dismissed without a dismissal, or the other way round',
        );
      }

      return {
        kind: row.state,
        surfacedAt,
        dismissal,
        // Kept without a route kind, since a dismissed pattern goes nowhere.
        closedTask: nonEmpty(row.routeTaskId)
          ? TaskId.of(row.routeTaskId)
          : null,
      };
    case 'watching':
      return { kind: row.state };
  }
};

export const toPattern = (row: Row, members: readonly MemberRow[]): Pattern =>
  Pattern.rehydrate({
    id: PatternId.of(row.id),
    workspaceId: WorkspaceId.of(row.workspaceId),
    teamId: TeamId.of(row.teamId),
    lineId: LineId.of(row.lineId),
    key: row.key,
    summary: row.summary,
    type: row.type,
    evidence: evidenceOf(row, members),
    stage: stageOf(row),
    searchFix:
      nonEmpty(row.searchFixPullRequest) && row.searchFixMergedAt !== null
        ? {
            pullRequest: PullRequestUrl.of(row.searchFixPullRequest),
            mergedAt: row.searchFixMergedAt,
            basedOn: row.searchFixBasedOn,
            fingerprint: row.searchFixFingerprint,
            takenAt: row.searchFixTakenAt,
            liveSince: row.searchFixLiveSince,
            verdict: row.searchFixVerdict && {
              ...row.searchFixVerdict,
              at: new Date(row.searchFixVerdict.at),
            },
            ...(row.searchFixBefore ? { before: row.searchFixBefore } : {}),
          }
        : null,
    outsideChange:
      nonEmpty(row.outsideChangeFingerprint) &&
      nonEmpty(row.outsideChangeBasedOn) &&
      row.outsideChangeLiveSince !== null &&
      row.outsideChangeUntil !== null
        ? {
            fingerprint: row.outsideChangeFingerprint,
            basedOn: row.outsideChangeBasedOn,
            liveSince: row.outsideChangeLiveSince,
            until: row.outsideChangeUntil,
            pullRequest: nonEmpty(row.outsideChangePullRequest)
              ? PullRequestUrl.of(row.outsideChangePullRequest)
              : null,
            searchId: row.outsideChangeSearchId,
          }
        : null,
    canaryVerdict: row.canaryVerdict && {
      ...row.canaryVerdict,
      pullRequest: PullRequestUrl.of(row.canaryVerdict.pullRequest),
      at: new Date(row.canaryVerdict.at),
      from: row.canaryVerdict.from ?? 'canary',
    },
    searchBlock: row.searchBlock && {
      since: new Date(row.searchBlock.since),
      reason: row.searchBlock.reason,
    },
    searchPullRequest:
      row.searchPullRequest === null
        ? null
        : PullRequestUrl.of(row.searchPullRequest),
    link:
      row.linkedTo !== null && row.linkReason !== null && row.linkedAt !== null
        ? {
            to: PatternId.of(row.linkedTo),
            reason: row.linkReason,
            at: row.linkedAt,
          }
        : null,
    separatedFrom: row.separatedFrom.map((each) => PatternId.of(each)),
    searchedWith:
      row.searchedWith === null ? null : PatternId.of(row.searchedWith),
    keptSearchStation:
      row.searchedStation === null ? null : StationId.of(row.searchedStation),
    merges: row.merges.map((each) => ({
      summary: each.summary,
      reason: each.reason,
      at: new Date(each.at),
    })),
    history: {
      filed: row.filedCount,
      merged: row.mergedCount,
      closed: row.closedCount,
      dismissed: row.dismissedCount,
    },
    version: row.version,
  });
