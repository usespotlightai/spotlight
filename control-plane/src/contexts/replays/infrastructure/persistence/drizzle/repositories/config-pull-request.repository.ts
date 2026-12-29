import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { notInList } from '@platform/persistence/drizzle/in-list';
import {
  codeOf,
  UNIQUE_VIOLATION,
  violates,
} from '@platform/persistence/drizzle/violations';
import {
  ConfigPullRequest,
  type ConfigPullRequestOrigin,
} from '@replays/domain/aggregates/config-pull-request.aggregate';
import { ConfigPullRequestVersionConflictError } from '@replays/domain/exceptions/config-pull-request-version-conflict.error';
import { PullRequestOpenAtStationError } from '@replays/domain/exceptions/pull-request-open-at-station.error';
import type {
  ConfigPullRequestPlace,
  ConfigPullRequestRepository,
  HostPullRequestKey,
} from '@replays/domain/repositories/config-pull-request.repository';
import { BranchName } from '@replays/domain/value-objects/branch-name.vo';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { CeilingRaise } from '@replays/domain/value-objects/ceiling-raise.vo';
import { CommitSha } from '@replays/domain/value-objects/commit-sha.vo';
import { ConfigPath } from '@replays/domain/value-objects/config-path.vo';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import type { ConfigPullRequestState } from '@replays/domain/value-objects/config-pull-request-state';
import { JudgeProposalId } from '@replays/domain/value-objects/judge-proposal-id.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import {
  closeFailureOf,
  reasonOf,
} from '@replays/infrastructure/persistence/drizzle/mappers/config-pull-request-reason.mapper';
import { configPullRequestStageOf } from '@replays/infrastructure/persistence/drizzle/mappers/config-pull-request-stage.mapper';
import { configPullRequest } from '@replays/infrastructure/persistence/drizzle/schemas/replays.schema';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import {
  and,
  asc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  type SQL,
  sql,
} from 'drizzle-orm';

const OPEN_AT_STATION = 'config_pull_request_open_station_idx';

type PullRequestRow = typeof configPullRequest.$inferSelect;

const PLACE = {
  id: configPullRequest.id,
  workspaceId: configPullRequest.workspaceId,
};

const toPlace = (
  row: Pick<PullRequestRow, 'id' | 'workspaceId'>,
): ConfigPullRequestPlace => ({
  id: ConfigPullRequestId.of(row.id),
  workspaceId: WorkspaceId.of(row.workspaceId),
});

const fingerprintOf = (raw: string | null): StationFingerprint | null =>
  raw === null ? null : StationFingerprint.of(raw);

const searchOf = (row: PullRequestRow): ConfigPullRequestOrigin => {
  if (row.searchId === null || row.candidateId === null) {
    throw new InconsistentStateError(
      'config pull request',
      'names its search and candidate, its judge proposal, or its raised ceiling',
    );
  }

  return {
    kind: 'search',
    searchId: SearchId.of(row.searchId),
    candidateId: CandidateId.of(row.candidateId),
  };
};

const toPullRequest = (row: PullRequestRow): ConfigPullRequest => {
  const id = ConfigPullRequestId.of(row.id);
  const origin: ConfigPullRequestOrigin =
    row.judgeProposalId !== null
      ? { kind: 'judge', proposalId: JudgeProposalId.of(row.judgeProposalId) }
      : row.ceilingRaise !== null
        ? { kind: 'ceiling', raise: CeilingRaise.rehydrate(row.ceilingRaise) }
        : row.revertsId !== null
          ? { kind: 'revert', reverts: ConfigPullRequestId.of(row.revertsId) }
          : searchOf(row);
  const station = {
    workspaceId: WorkspaceId.of(row.workspaceId),
    teamId: TeamId.of(row.teamId),
    lineId: LineId.of(row.lineId),
    stationId: StationId.of(row.stationId),
  };
  const candidateName = CandidateName.rehydrate(row.candidateName);
  const repository =
    row.repository === null ? null : Repository.of(row.repository);
  const path = row.path === null ? null : ConfigPath.of(row.path);
  const branch = BranchName.of(row.branch);
  const url = row.url === null ? null : PullRequestUrl.of(row.url);
  const basedOn = fingerprintOf(row.basedOn);
  const proposing = fingerprintOf(row.proposing);
  const closeFailure = closeFailureOf(row);
  const reason = reasonOf(row);
  const lastCommit =
    row.lastCommit === null ? null : CommitSha.of(row.lastCommit);

  return ConfigPullRequest.rehydrate({
    id,
    origin,
    station,
    stationKey: row.stationKey,
    candidateName,
    branch,
    stage: configPullRequestStageOf({
      state: row.state,
      repository,
      path,
      url,
      number: row.number,
      hostId: row.hostId,
      basedOn,
      proposing,
      checkedAt: row.checkedAt,
      // Nothing but its close changed one that closed before this was stored. One Spotlight gave up closing never closed on GitHub.
      stateAt:
        row.stateAt ??
        (row.state === 'closed' && closeFailure === null
          ? row.updatedAt
          : null),
      closedBecause: row.closedBecause,
      closeFailure,
      movedFields: row.movedFields,
      reason,
      dueAt: row.dueAt,
      blockedSince: row.blockedSince,
      mergedAt: row.mergedAt,
      appliedAt: row.appliedAt,
      revert:
        row.revertedAt === null
          ? null
          : {
              at: row.revertedAt,
              by: nonEmpty(row.revertedBy)
                ? PullRequestUrl.of(row.revertedBy)
                : null,
              reason: row.revertReason,
            },
    }),
    retries: row.retries,
    lastCommit,
    madeFiles: row.madeFiles ?? [],
    canaryRoute: row.canaryRoute,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    version: row.version,
  });
};

const columnsOf = (aggregate: ConfigPullRequest) => ({
  workspaceId: aggregate.workspaceId.value,
  teamId: aggregate.teamId.value,
  searchId: aggregate.searchId?.value ?? null,
  candidateId: aggregate.candidateId?.value ?? null,
  judgeProposalId: aggregate.judgeProposalId?.value ?? null,
  ceilingRaise: aggregate.ceilingRaise?.toPrimitives() ?? null,
  revertsId: aggregate.reverts?.value ?? null,
  lineId: aggregate.station.lineId.value,
  stationId: aggregate.station.stationId.value,
  stationKey: aggregate.stationKey,
  candidateName: aggregate.candidateName.value,
  repository: aggregate.repository?.value ?? null,
  path: aggregate.path,
  branch: aggregate.branch,
  state: aggregate.current,
  open: aggregate.isOpen,
  url: aggregate.url?.value ?? null,
  number: aggregate.number,
  hostId: aggregate.hostId,
  basedOn: aggregate.basedOn?.value ?? null,
  proposing: aggregate.proposing?.value ?? null,
  checkedAt: aggregate.checkedAt,
  stateAt: aggregate.stateAt,
  closedBecause: aggregate.closedBecause,
  movedFields: aggregate.movedFields,
  closeFailureCode: aggregate.closeFailure?.code ?? null,
  closeFailureMessage: aggregate.closeFailure?.message ?? null,
  errorCode: aggregate.reason?.code ?? null,
  errorMessage: aggregate.reason?.message ?? null,
  errorAttribute: aggregate.reason?.attribute ?? null,
  errorExpression: aggregate.reason?.expression ?? null,
  errorWanted: aggregate.reason?.wanted ?? null,
  retries: aggregate.retries,
  lastCommit: aggregate.lastCommit,
  madeFiles: aggregate.madeFiles.length > 0 ? aggregate.madeFiles : null,
  canaryRoute: aggregate.canaryRoute,
  dueAt: aggregate.dueAt,
  blockedSince: aggregate.blockedSince,
  mergedAt: aggregate.mergedAt,
  appliedAt: aggregate.appliedAt,
  revertedAt: aggregate.revert?.at ?? null,
  revertedBy: aggregate.revert?.by?.value ?? null,
  revertReason: aggregate.revert?.reason ?? null,
  createdAt: aggregate.createdAt,
  updatedAt: aggregate.updatedAt,
});

@Injectable()
export class DrizzleConfigPullRequestRepository implements ConfigPullRequestRepository {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
  ) {}

  async find(id: ConfigPullRequestId): Promise<ConfigPullRequest | null> {
    const found = firstOf(await this.where(eq(configPullRequest.id, id.value)));

    return found ?? null;
  }

  async forCandidate(
    searchId: SearchId,
    candidateId: CandidateId,
  ): Promise<ConfigPullRequest | null> {
    const found = firstOf(
      await this.where(
        and(
          eq(configPullRequest.searchId, searchId.value),
          eq(configPullRequest.candidateId, candidateId.value),
        ),
      ),
    );

    return found ?? null;
  }

  async revertOf(id: ConfigPullRequestId): Promise<ConfigPullRequest | null> {
    return (
      firstOf(await this.where(eq(configPullRequest.revertsId, id.value))) ??
      null
    );
  }

  revertsAt(stationId: StationId): Promise<readonly ConfigPullRequest[]> {
    return this.where(
      and(
        eq(configPullRequest.stationId, stationId.value),
        isNotNull(configPullRequest.revertsId),
      ),
    );
  }

  ofSearch(searchId: SearchId): Promise<readonly ConfigPullRequest[]> {
    return this.where(eq(configPullRequest.searchId, searchId.value));
  }

  findMany(
    ids: readonly ConfigPullRequestId[],
  ): Promise<readonly ConfigPullRequest[]> {
    if (ids.length === 0) {
      return Promise.resolve([]);
    }

    return this.where(
      inArray(configPullRequest.id, [
        ...new Set(ids.map((each) => each.value)),
      ]),
    );
  }

  ofTeam(teamId: TeamId): Promise<readonly ConfigPullRequest[]> {
    return this.where(eq(configPullRequest.teamId, teamId.value));
  }

  async openAtStation(stationId: StationId): Promise<boolean> {
    const found = firstOf(
      await this.context.db
        .select({ id: configPullRequest.id })
        .from(configPullRequest)
        .where(
          and(
            eq(configPullRequest.stationId, stationId.value),
            eq(configPullRequest.open, true),
          ),
        )
        .limit(1),
    );

    return found !== undefined;
  }

  async openOfStation(stationId: StationId): Promise<ConfigPullRequest | null> {
    return (
      firstOf(
        await this.where(
          and(
            eq(configPullRequest.stationId, stationId.value),
            eq(configPullRequest.open, true),
          ),
        ),
      ) ?? null
    );
  }

  due(
    state: Extract<ConfigPullRequestState, 'opening' | 'blocked' | 'closing'>,
    now: Date,
  ): Promise<readonly ConfigPullRequest[]> {
    return this.where(
      and(
        eq(configPullRequest.state, state),
        lte(configPullRequest.dueAt, now),
      ),
    );
  }

  async fromHost(
    workspaceId: WorkspaceId,
    pullRequest: HostPullRequestKey,
  ): Promise<ConfigPullRequest | null> {
    const found = firstOf(
      await this.where(
        and(
          eq(configPullRequest.workspaceId, workspaceId.value),
          pullRequest.hostId === null
            ? and(
                eq(
                  sql`lower(${configPullRequest.repository})`,
                  pullRequest.repository.toLowerCase(),
                ),
                eq(configPullRequest.number, pullRequest.number),
              )
            : eq(configPullRequest.hostId, pullRequest.hostId),
        ),
      ),
    );

    return found ?? null;
  }

  async dueForCheck(
    checkedBefore: Date,
    limit: number,
    except: readonly ConfigPullRequestId[],
  ): Promise<readonly ConfigPullRequestPlace[]> {
    const rows = await this.context.db
      .select(PLACE)
      .from(configPullRequest)
      .where(
        and(
          eq(configPullRequest.state, 'opened'),
          lt(configPullRequest.checkedAt, checkedBefore),
          notInList(
            configPullRequest.id,
            except.map((each) => each.value),
          ),
        ),
      )
      .orderBy(asc(configPullRequest.checkedAt), asc(configPullRequest.id))
      .limit(limit);

    return rows.map(toPlace);
  }

  openRaisesAt(stationId: StationId): Promise<readonly ConfigPullRequest[]> {
    return this.where(
      and(
        eq(configPullRequest.stationId, stationId.value),
        eq(configPullRequest.open, true),
        isNotNull(configPullRequest.ceilingRaise),
      ),
    );
  }

  openRaisesOnLine(lineId: LineId): Promise<readonly ConfigPullRequest[]> {
    return this.where(
      and(
        eq(configPullRequest.lineId, lineId.value),
        eq(configPullRequest.open, true),
        isNotNull(configPullRequest.ceilingRaise),
      ),
    );
  }

  raisesAt(stationId: StationId): Promise<readonly ConfigPullRequest[]> {
    return this.where(
      and(
        eq(configPullRequest.stationId, stationId.value),
        isNotNull(configPullRequest.ceilingRaise),
      ),
    );
  }

  openedOnLine(lineId: LineId): Promise<readonly ConfigPullRequest[]> {
    return this.where(
      and(
        eq(configPullRequest.lineId, lineId.value),
        eq(configPullRequest.state, 'opened'),
      ),
    );
  }

  blockedOnLine(lineId: LineId): Promise<readonly ConfigPullRequest[]> {
    return this.where(
      and(
        eq(configPullRequest.lineId, lineId.value),
        eq(configPullRequest.state, 'blocked'),
      ),
    );
  }

  blockedIn(
    workspaceId: WorkspaceId,
    repository: string,
  ): Promise<readonly ConfigPullRequest[]> {
    return this.where(
      and(
        eq(configPullRequest.workspaceId, workspaceId.value),
        eq(
          sql`lower(${configPullRequest.repository})`,
          repository.toLowerCase(),
        ),
        eq(configPullRequest.state, 'blocked'),
      ),
    );
  }

  mergedAt(stationId: StationId): Promise<readonly ConfigPullRequest[]> {
    return this.where(
      and(
        eq(configPullRequest.stationId, stationId.value),
        eq(configPullRequest.state, 'merged'),
        isNull(configPullRequest.revertedAt),
      ),
    );
  }

  async madeFilesAt(
    stationId: StationId,
    repository: Repository,
  ): Promise<readonly string[]> {
    const rows = await this.context.db
      .select({ madeFiles: configPullRequest.madeFiles })
      .from(configPullRequest)
      .where(
        and(
          eq(configPullRequest.stationId, stationId.value),
          eq(configPullRequest.state, 'merged'),
          eq(
            sql`lower(${configPullRequest.repository})`,
            repository.value.toLowerCase(),
          ),
          isNotNull(configPullRequest.madeFiles),
        ),
      );

    return rows.flatMap((each) => each.madeFiles ?? []);
  }

  mergedOnLine(
    lineId: LineId,
    since: Date,
  ): Promise<readonly ConfigPullRequest[]> {
    return this.where(
      and(
        eq(configPullRequest.lineId, lineId.value),
        eq(configPullRequest.state, 'merged'),
        isNull(configPullRequest.revertedAt),
        gte(configPullRequest.mergedAt, since),
      ),
    );
  }

  async mergedNotTaken(
    since: Date,
  ): Promise<readonly ConfigPullRequestPlace[]> {
    const rows = await this.context.db
      .select(PLACE)
      .from(configPullRequest)
      .where(
        and(
          eq(configPullRequest.state, 'merged'),
          isNull(configPullRequest.appliedAt),
          isNull(configPullRequest.revertedAt),
          gte(configPullRequest.mergedAt, since),
        ),
      )
      .orderBy(asc(configPullRequest.createdAt), asc(configPullRequest.id));

    return rows.map(toPlace);
  }

  async add(added: ConfigPullRequest): Promise<void> {
    await this.context.inTransaction(async () => {
      await this.context.db
        .insert(configPullRequest)
        .values({
          id: added.id.value,
          ...columnsOf(added),
          version: added.version,
        })
        .catch((error: unknown) => {
          if (violates(error, UNIQUE_VIOLATION, OPEN_AT_STATION)) {
            throw new PullRequestOpenAtStationError(added.station.stationId);
          }
          if (codeOf(error) === UNIQUE_VIOLATION) {
            throw new ConfigPullRequestVersionConflictError(added.id.value);
          }
          throw error;
        });
      await this.events.dispatch(added.pullEvents());
    });
  }

  async save(saved: ConfigPullRequest): Promise<void> {
    await this.context.inTransaction(async () => {
      const at = and(
        eq(configPullRequest.id, saved.id.value),
        eq(configPullRequest.version, saved.version),
      );
      const written = saved.isDeleted
        ? await this.context.db
            .delete(configPullRequest)
            .where(at)
            .returning({ id: configPullRequest.id })
        : await this.context.db
            .update(configPullRequest)
            .set({ ...columnsOf(saved), version: saved.version + 1 })
            .where(at)
            .returning({ id: configPullRequest.id })
            .catch((error: unknown) => {
              if (violates(error, UNIQUE_VIOLATION, OPEN_AT_STATION)) {
                throw new PullRequestOpenAtStationError(
                  saved.station.stationId,
                );
              }
              if (codeOf(error) === UNIQUE_VIOLATION) {
                return [];
              }
              throw error;
            });

      if (written.length === 0) {
        throw new ConfigPullRequestVersionConflictError(saved.id.value);
      }

      await this.events.dispatch(saved.pullEvents());
    });
  }

  private async where(
    where: SQL | undefined,
  ): Promise<readonly ConfigPullRequest[]> {
    return (
      await this.context.db
        .select()
        .from(configPullRequest)
        .where(where)
        .orderBy(asc(configPullRequest.createdAt), asc(configPullRequest.id))
    ).map(toPullRequest);
  }
}
