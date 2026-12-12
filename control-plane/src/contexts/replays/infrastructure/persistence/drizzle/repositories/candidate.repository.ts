import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { Candidate } from '@replays/domain/aggregates/candidate.aggregate';
import { CandidateVersionConflictError } from '@replays/domain/exceptions/candidate-version-conflict.error';
import type { CandidateRepository } from '@replays/domain/repositories/candidate.repository';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { CandidateScoring } from '@replays/domain/value-objects/candidate-scoring.vo';
import { PlannedHookDocument } from '@replays/domain/value-objects/planned-hook-document.vo';
import { PlannedLine } from '@replays/domain/value-objects/planned-line.vo';
import { PlannedMemorySets } from '@replays/domain/value-objects/planned-memory-sets.vo';
import { PlannedRef } from '@replays/domain/value-objects/planned-ref.vo';
import { ReplayedHooks } from '@replays/domain/value-objects/replayed-hooks.vo';
import { RubricVersion } from '@replays/domain/value-objects/rubric-version.vo';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { StationChanges } from '@replays/domain/value-objects/station-changes.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { StationHashes } from '@replays/domain/value-objects/station-hashes.vo';
import { StationPath } from '@replays/domain/value-objects/station-path.vo';
import { candidateSearchOf } from '@replays/infrastructure/persistence/drizzle/mappers/candidate-search.mapper';
import { replayCandidate } from '@replays/infrastructure/persistence/drizzle/schemas/replays.schema';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, asc, eq, inArray, type SQL } from 'drizzle-orm';

type CandidateRow = typeof replayCandidate.$inferSelect;

const refOf = (row: CandidateRow): PlannedRef | null =>
  row.kind === 'planned'
    ? PlannedRef.of({
        commit: row.referenceCommit,
        pullRequest: row.referencePullRequest,
      })
    : null;

const stationPathOf = (row: CandidateRow): StationPath => {
  const address = StationPath.of(row.teamKey, row.lineKey, row.stationKey);

  if (!address) {
    throw new InconsistentStateError(
      'replay candidate',
      `is stored at a station path that is not valid: ${row.teamKey}/${row.lineKey}/${row.stationKey}`,
    );
  }

  return address;
};

const toCandidate = (row: CandidateRow): Candidate =>
  Candidate.rehydrate({
    id: CandidateId.of(row.id),
    station: {
      workspaceId: WorkspaceId.of(row.workspaceId),
      teamId: TeamId.of(row.teamId),
      lineId: LineId.of(row.lineId),
      stationId: StationId.of(row.stationId),
    },
    address: stationPathOf(row),
    name: CandidateName.rehydrate(row.name),
    kind: row.kind,
    block: StationBlock.of(row.station),
    fingerprint: StationFingerprint.of(row.fingerprint),
    hashes: StationHashes.of({
      behaviour: row.behaviourHash,
      scoring: row.scoringHash,
    }),
    line: row.lineFields ? PlannedLine.of(row.lineFields) : null,
    hooks: ReplayedHooks.of(
      row.plannedHooks.map(({ key, definition, removed }) => ({
        key,
        definition: definition && PlannedHookDocument.of(key, definition),
        removed,
      })),
    ),
    memories: PlannedMemorySets.of(
      row.plannedMemories.map((each) => ({
        ...each,
        removed: each.files === null,
      })),
    ),
    scoring: CandidateScoring.of({
      checksChanges: row.checksChanges,
      judge: JudgeCriteria.of({
        claims: row.claims,
        passThreshold: row.passThreshold,
        mustHold: row.mustHold,
      }),
      rubricVersion: RubricVersion.optional(row.rubricVersion),
    }),
    changedFrom: StationChanges.of(
      StationFingerprint.of(row.changedFrom),
      row.changes,
    ),
    search: candidateSearchOf(row),
    ref: refOf(row),
    createdAt: row.createdAt,
    version: row.version,
  });

@Injectable()
export class DrizzleCandidateRepository implements CandidateRepository {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
  ) {}

  async find(id: CandidateId): Promise<Candidate | null> {
    const found = firstOf(await this.where(eq(replayCandidate.id, id.value)));

    return found ?? null;
  }

  findMany(ids: readonly CandidateId[]): Promise<readonly Candidate[]> {
    if (ids.length === 0) {
      return Promise.resolve([]);
    }

    return this.where(
      inArray(replayCandidate.id, [...new Set(ids.map((each) => each.value))]),
    );
  }

  ofTeam(teamId: TeamId): Promise<readonly Candidate[]> {
    return this.where(eq(replayCandidate.teamId, teamId.value));
  }

  async save(saved: Candidate): Promise<void> {
    if (!saved.isDeleted) {
      return;
    }

    await this.context.inTransaction(async () => {
      const written = await this.context.db
        .delete(replayCandidate)
        .where(
          and(
            eq(replayCandidate.id, saved.id.value),
            eq(replayCandidate.version, saved.version),
          ),
        )
        .returning({ id: replayCandidate.id });

      if (written.length === 0) {
        throw new CandidateVersionConflictError(saved.id.value);
      }

      await this.events.dispatch(saved.pullEvents());
    });
  }

  async add(added: Candidate): Promise<void> {
    await this.context.inTransaction(async () => {
      const written = await this.context.db
        .insert(replayCandidate)
        .values({
          id: added.id.value,
          workspaceId: added.workspaceId.value,
          teamId: added.teamId.value,
          lineId: added.station.lineId.value,
          stationId: added.station.stationId.value,
          teamKey: added.stationPath.teamKey,
          lineKey: added.stationPath.lineKey,
          stationKey: added.stationPath.stationKey,
          name: added.name.value,
          kind: added.kind,
          station: { ...added.block.value },
          fingerprint: added.fingerprint.value,
          behaviourHash: added.hashes.behaviour,
          scoringHash: added.hashes.scoring,
          lineFields: added.line?.value ?? null,
          plannedHooks: added.hooks.hooks.map(
            ({ key, definition, removed }) => ({
              key,
              definition: definition?.fields ?? null,
              removed,
            }),
          ),
          plannedMemories: added.memories.value.map((each) => ({ ...each })),
          checksChanges: added.scoring.checksChanges,
          claims: [...added.scoring.judge.claims],
          passThreshold: added.scoring.judge.passThreshold,
          mustHold: [...added.scoring.judge.mustHold],
          rubricVersion: added.scoring.rubricVersion,
          changedFrom: added.changedFrom.from.value,
          changes: added.changedFrom.changes.map((each) => ({ ...each })),
          searchId: added.search?.searchId.value ?? null,
          iteration: added.search?.iteration ?? null,
          hypothesis: added.search?.hypothesis.value ?? null,
          hiding: added.search?.hiding.map((each) => ({ ...each })) ?? [],
          referenceCommit: added.ref?.commit ?? null,
          referencePullRequest: added.ref?.pullRequest ?? null,
          createdAt: added.createdAt,
          version: added.version,
        })
        .onConflictDoNothing({ target: replayCandidate.id })
        .returning({ id: replayCandidate.id });

      if (written.length === 0) {
        throw new CandidateVersionConflictError(added.id.value);
      }

      await this.events.dispatch(added.pullEvents());
    });
  }

  private async where(
    condition: SQL,
    lock: 'update' | 'share' | null = null,
  ): Promise<readonly Candidate[]> {
    const query = this.context.db
      .select()
      .from(replayCandidate)
      .where(condition)
      .orderBy(asc(replayCandidate.createdAt), asc(replayCandidate.id));
    const rows = lock ? await query.for(lock) : await query;

    return rows.map(toCandidate);
  }
}
