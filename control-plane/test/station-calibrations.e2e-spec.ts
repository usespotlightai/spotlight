import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { StationCalibration } from '@replays/domain/aggregates/station-calibration.aggregate';
import { StationSearchSchedule } from '@replays/domain/aggregates/station-search-schedule.aggregate';
import { StationCalibrationVersionConflictError } from '@replays/domain/exceptions/station-calibration-version-conflict.error';
import {
  aSearch,
  FINGERPRINT,
  LIVE_FINGERPRINT,
  later,
  NOW,
  searchRunIds,
  STATION,
} from '@replays/domain/replays.fake-spec';
import { figuresOf } from '@replays/domain/services/replay-calibration';
import { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { RubricVersion } from '@replays/domain/value-objects/rubric-version.vo';
import { DrizzleSearchJudgeSpends } from '@replays/infrastructure/persistence/drizzle/ledgers/search-judge-spends.ledger';
import { DrizzleSearchRepository } from '@replays/infrastructure/persistence/drizzle/repositories/search.repository';
import { DrizzleStationCalibrationRepository } from '@replays/infrastructure/persistence/drizzle/repositories/station-calibration.repository';
import { DrizzleStationSearchScheduleRepository } from '@replays/infrastructure/persistence/drizzle/repositories/station-search-schedule.repository';
import { firstOf } from '@shared-kernel/domain/item-at';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';

let database: TestDatabase;
let calibrations: DrizzleStationCalibrationRepository;
let searches: DrizzleSearchRepository;
let schedules: DrizzleStationSearchScheduleRepository;

const SET = ReplaySetId.of('set_1');

const RUBRIC = RubricVersion.of('c'.repeat(64));

const STANDARD = CalibrationStandard.of({});

const measured = (
  rubricVersion: RubricVersion | null,
  fingerprint = LIVE_FINGERPRINT,
  at = NOW,
) =>
  StationCalibration.measured({
    station: STATION,
    setId: SET,
    fingerprint,
    rubricVersion,
    replayId: ReplayId.of('replay_1'),
    figures: figuresOf({
      runs: 62,
      succeeded: 19,
      pairedTasks: 25,
      uncorrectedTasks: 25,
      discordantTasks: 5,
      sentBackRuns: 12,
      sentBackSucceeded: 3,
      sentBackTasks: 6,
      sentBackMeasure: 'own-work',
      missedClaims: [{ claim: 'Adds a test.', failed: 30 }],
      referenceMisses: 12,
    }),
    at,
  });

beforeAll(async () => {
  database = await openDatabase('station_calibrations');
  const context = new DrizzleContext(database.db);
  const dispatcher = { dispatch: async () => {} };

  calibrations = new DrizzleStationCalibrationRepository(context, dispatcher);
  searches = new DrizzleSearchRepository(
    context,
    dispatcher,
    new DrizzleSearchJudgeSpends(context),
  );
  schedules = new DrizzleStationSearchScheduleRepository(context, dispatcher);
});

afterAll(async () => {
  await database.close();
});

beforeEach(async () => {
  await database.db.execute(
    'truncate station_calibration, replay_search, station_search_schedule cascade',
  );
});

describe('DrizzleStationCalibrationRepository', () => {
  it('keeps one reading per config and rubric, a missing rubric included', async () => {
    await calibrations.add(measured(null));
    await calibrations.add(measured(RUBRIC));

    await expect(calibrations.add(measured(null))).rejects.toBeInstanceOf(
      StationCalibrationVersionConflictError,
    );

    const found = present(
      await calibrations.forConfig(STATION.stationId, LIVE_FINGERPRINT, null),
    );

    expect(found.rubricVersion).toBeNull();
    expect(found.figures).toEqual({
      runs: 62,
      succeeded: 19,
      success: 19 / 62,
      uncorrectedTasks: 25,
      pairedTasks: 25,
      discordantTasks: 5,
      discordance: 0.2,
      distinctPairedTasks: 25,
      sentBackRuns: 12,
      sentBackSucceeded: 3,
      sentBackSuccess: 0.25,
      sentBackTasks: 6,
      sentBackMeasure: 'own-work',
      missedClaims: [{ claim: 'Adds a test.', failed: 30, mustHold: false }],
      referenceMisses: 12,
      unreachedRuns: 0,
      conflictOnlyRuns: 0,
      unattributedRuns: 0,
    });
    expect(
      (
        await calibrations.forConfig(
          STATION.stationId,
          LIVE_FINGERPRINT,
          RUBRIC,
        )
      )?.rubricVersion,
    ).toBe(RUBRIC);
    expect(
      await calibrations.forConfig(STATION.stationId, FINGERPRINT, null),
    ).toBeNull();
  });

  it('reads a reading stored before DOP-78 as pairing each task once', async () => {
    await calibrations.add(measured(null));
    await database.db.execute(
      'update station_calibration set distinct_paired_tasks = null',
    );

    expect(
      present(
        await calibrations.forConfig(STATION.stationId, LIVE_FINGERPRINT, null),
      ).figures,
    ).toMatchObject({ pairedTasks: 25, distinctPairedTasks: 25 });
  });

  it('saves a newer reading once, reads the newest of the station, and deletes those of a set', async () => {
    await calibrations.add(measured(null));
    await calibrations.add(measured(null, FINGERPRINT, later(-1)));

    const kept = present(
      await calibrations.forConfig(STATION.stationId, LIVE_FINGERPRINT, null),
    );
    const remeasured = kept.remeasured(
      {
        replayId: ReplayId.of('replay_2'),
        figures: figuresOf({
          runs: 60,
          succeeded: 48,
          pairedTasks: 30,
          uncorrectedTasks: 30,
          discordantTasks: 3,
        }),
        at: later(1),
      },
      STANDARD,
      { id: SET, changedAt: NOW, referenceQuestion: 'change' },
    );

    await calibrations.save(remeasured);

    await expect(calibrations.save(remeasured)).rejects.toBeInstanceOf(
      StationCalibrationVersionConflictError,
    );

    const newest = present(
      firstOf(await calibrations.ofStation(STATION.stationId)),
    );

    expect(newest.replayId.value).toBe('replay_2');
    expect(newest.version).toBe(1);
    expect(newest.figures.success).toBe(0.8);

    for (const each of await calibrations.ofSet(SET)) {
      await calibrations.save(each.delete());
    }

    expect(await calibrations.ofStation(STATION.stationId)).toEqual([]);
  });
});

describe('the calibration reasons a search ends or is skipped for', () => {
  it('stores a search ended because its seed showed replay does not track live', async () => {
    const started = aSearch();

    await searches.add(started);
    await searches.save(
      started.recordReplayEndState(
        ReplayId.of('replay_seed'),
        'finished',
        { spent: Money.of(5, 'USD'), unpriced: 0 },
        NOW,
        searchRunIds(),
        false,
        false,
        { kind: 'sent-back', read: 3, needed: 5, set: null },
      ),
    );

    const found = await searches.find(started.id);

    expect(found?.stopReason).toBe('replay-uncalibrated');
    expect(found?.calibrationLack).toEqual({
      kind: 'sent-back',
      read: 3,
      needed: 5,
      set: null,
    });
  });

  it.each(['replay-off-live', 'calibrating'] as const)(
    'stores a station search skipped as %s',
    async (reason) => {
      const created = StationSearchSchedule.create({
        station: STATION,
        setId: SET,
        at: NOW,
      });

      await schedules.add(created);
      await schedules.save(created.skipped(reason, NOW, later(1)));

      expect(
        (await schedules.ofStation(STATION.stationId))?.lastSkip?.reason,
      ).toBe(reason);
    },
  );
});
