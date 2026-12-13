import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { StationCalibration } from '@replays/domain/aggregates/station-calibration.aggregate';
import { StationCalibrationVersionConflictError } from '@replays/domain/exceptions/station-calibration-version-conflict.error';
import type { StationCalibrationRepository } from '@replays/domain/repositories/station-calibration.repository';
import { figuresOf } from '@replays/domain/services/replay-calibration';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { RubricVersion } from '@replays/domain/value-objects/rubric-version.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { stationCalibration } from '@replays/infrastructure/persistence/drizzle/schemas/replays.schema';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, desc, eq, isNull, type SQL } from 'drizzle-orm';

type CalibrationRow = typeof stationCalibration.$inferSelect;

const toCalibration = (row: CalibrationRow): StationCalibration =>
  StationCalibration.rehydrate({
    station: {
      workspaceId: WorkspaceId.of(row.workspaceId),
      teamId: TeamId.of(row.teamId),
      lineId: LineId.of(row.lineId),
      stationId: StationId.of(row.stationId),
    },
    setId: ReplaySetId.of(row.setId),
    fingerprint: StationFingerprint.of(row.fingerprint),
    agentFingerprint:
      row.agentFingerprint === null
        ? null
        : StationFingerprint.of(row.agentFingerprint),
    rubricVersion: RubricVersion.optional(row.rubricVersion),
    replayId: ReplayId.of(row.replayId),
    figures: figuresOf({
      ...row,
      // Readings stored before DOP-78 paired each task once.
      distinctPairedTasks: row.distinctPairedTasks ?? row.pairedTasks,
    }),
    passRule: row.passRule && {
      ...row.passRule,
      claimsMet: [...row.passRule.claimsMet],
    },
    measuredAt: row.measuredAt,
    version: row.version,
  });

const measureOf = (calibration: StationCalibration) => ({
  setId: calibration.setId.value,
  replayId: calibration.replayId.value,
  runs: calibration.figures.runs,
  succeeded: calibration.figures.succeeded,
  pairedTasks: calibration.figures.pairedTasks,
  discordantTasks: calibration.figures.discordantTasks,
  distinctPairedTasks: calibration.figures.distinctPairedTasks,
  uncorrectedTasks: calibration.figures.uncorrectedTasks,
  sentBackRuns: calibration.figures.sentBackRuns,
  sentBackSucceeded: calibration.figures.sentBackSucceeded,
  sentBackTasks: calibration.figures.sentBackTasks,
  sentBackMeasure: calibration.figures.sentBackMeasure,
  missedClaims: calibration.figures.missedClaims,
  referenceMisses: calibration.figures.referenceMisses,
  unreachedRuns: calibration.figures.unreachedRuns,
  conflictOnlyRuns: calibration.figures.conflictOnlyRuns,
  unattributedRuns: calibration.figures.unattributedRuns,
  passRule: calibration.passRule,
  measuredAt: calibration.measuredAt,
});

const configIs = (
  stationId: StationId,
  fingerprint: StationFingerprint,
  rubricVersion: RubricVersion | null,
): SQL | undefined =>
  and(
    eq(stationCalibration.stationId, stationId.value),
    eq(stationCalibration.fingerprint, fingerprint.value),
    rubricVersion === null
      ? isNull(stationCalibration.rubricVersion)
      : eq(stationCalibration.rubricVersion, rubricVersion),
  );

@Injectable()
export class DrizzleStationCalibrationRepository implements StationCalibrationRepository {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
  ) {}

  async forConfig(
    stationId: StationId,
    fingerprint: StationFingerprint,
    rubricVersion: RubricVersion | null,
  ): Promise<StationCalibration | null> {
    const found = firstOf(
      await this.context.db
        .select()
        .from(stationCalibration)
        .where(configIs(stationId, fingerprint, rubricVersion)),
    );

    return found ? toCalibration(found) : null;
  }

  async ofStation(
    stationId: StationId,
  ): Promise<readonly StationCalibration[]> {
    return (
      await this.context.db
        .select()
        .from(stationCalibration)
        .where(eq(stationCalibration.stationId, stationId.value))
        .orderBy(desc(stationCalibration.measuredAt))
    ).map(toCalibration);
  }

  async ofSet(setId: ReplaySetId): Promise<readonly StationCalibration[]> {
    return (
      await this.context.db
        .select()
        .from(stationCalibration)
        .where(eq(stationCalibration.setId, setId.value))
    ).map(toCalibration);
  }

  async add(added: StationCalibration): Promise<void> {
    const { station } = added;
    const written = await this.context.db
      .insert(stationCalibration)
      .values({
        workspaceId: station.workspaceId.value,
        teamId: station.teamId.value,
        lineId: station.lineId.value,
        stationId: station.stationId.value,
        fingerprint: added.fingerprint.value,
        agentFingerprint: added.agentFingerprint?.value ?? null,
        rubricVersion: added.rubricVersion,
        ...measureOf(added),
        version: added.version,
      })
      .onConflictDoNothing()
      .returning({ stationId: stationCalibration.stationId });

    if (written.length === 0) {
      throw new StationCalibrationVersionConflictError(station.stationId);
    }

    await this.events.dispatch(added.pullEvents());
  }

  async save(saved: StationCalibration): Promise<void> {
    const at = and(
      configIs(saved.station.stationId, saved.fingerprint, saved.rubricVersion),
      eq(stationCalibration.version, saved.version),
    );
    const written = saved.isDeleted
      ? await this.context.db
          .delete(stationCalibration)
          .where(at)
          .returning({ stationId: stationCalibration.stationId })
      : await this.context.db
          .update(stationCalibration)
          .set({ ...measureOf(saved), version: saved.version + 1 })
          .where(at)
          .returning({ stationId: stationCalibration.stationId });

    if (written.length === 0) {
      throw new StationCalibrationVersionConflictError(saved.station.stationId);
    }

    await this.events.dispatch(saved.pullEvents());
  }
}
