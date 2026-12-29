import { StationCalibration } from '@replays/domain/aggregates/station-calibration.aggregate';
import {
  FINGERPRINT,
  NOW,
  STATION,
  LIVE_FINGERPRINT,
} from '@replays/domain/replays.fake-spec';
import {
  calibrationGateOf,
  calibrationStatusOf,
  measuredAaOf,
  noiseDiscordanceOf,
  patternNoiseGateOf,
  searchabilityCaveatOf,
  searchCaveatOf,
  seedCalibrates,
  settledReadingOf,
  stopsSearch,
} from '@replays/domain/services/calibration-status';
import { figuresOf } from '@replays/domain/services/replay-calibration';
import { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { describe, expect, it } from 'vitest';

const REFUSING = CalibrationStandard.of({});

const WARNING = CalibrationStandard.of({ refuses: false });

const MEASURING = ReplayId.of('replay_measuring');

interface SentBack {
  readonly tasks: number;
  readonly succeeded: number;
  readonly missedClaims?: readonly { claim: string; failed: number }[];
}

// Each task of a side is replayed twice; `succeeded` counts the accepted side's runs.
const measured = (
  succeeded: number,
  discordant: number,
  paired = 10,
  uncorrected = paired,
  sentBack: SentBack = { tasks: 0, succeeded: 0 },
) =>
  StationCalibration.measured({
    station: STATION,
    setId: ReplaySetId.of('set_1'),
    fingerprint: LIVE_FINGERPRINT,
    rubricVersion: null,
    replayId: ReplayId.of('replay_1'),
    figures: figuresOf({
      runs: uncorrected * 2,
      succeeded,
      pairedTasks: paired,
      uncorrectedTasks: uncorrected,
      discordantTasks: discordant,
      sentBackRuns: sentBack.tasks * 2,
      sentBackSucceeded: sentBack.succeeded,
      sentBackTasks: sentBack.tasks,
      missedClaims: sentBack.missedClaims ?? [],
    }),
    at: NOW,
  });

const statusOf = (
  current: StationCalibration | null,
  newest: StationCalibration | null = current,
  measuring: ReplayId | null = null,
) =>
  calibrationStatusOf({
    current,
    newest,
    measuring,
    standard: REFUSING,
    question: 'change',
  });

describe('noiseDiscordanceOf (R10-30)', () => {
  it('reads the measured A/A discordance, else assumes the most the standard allows', () => {
    expect(noiseDiscordanceOf(statusOf(measured(14, 2)), REFUSING)).toEqual({
      discordance: 0.2,
      assumed: false,
    });
    expect(noiseDiscordanceOf(statusOf(measured(14, 1)), REFUSING)).toEqual({
      discordance: 0.1,
      assumed: false,
    });
    expect(noiseDiscordanceOf(statusOf(null, null), REFUSING)).toEqual({
      discordance: REFUSING.maxDiscordance,
      assumed: true,
    });
    expect(noiseDiscordanceOf(null, REFUSING)).toEqual({
      discordance: 0.2,
      assumed: true,
    });
  });
});

describe('calibrationStatusOf', () => {
  it('reads missing, stale, too few, off live or tracking live', () => {
    expect(statusOf(null, null).kind).toBe('missing');
    expect(statusOf(null, measured(20, 0)).kind).toBe('stale');
    expect(statusOf(measured(9, 0, 9)).kind).toBe('too-few');
    expect(statusOf(measured(14, 2)).kind).toBe('tracks-live');
    expect(statusOf(measured(6, 2))).toMatchObject({
      kind: 'off-live',
      shortfalls: ['success'],
    });
  });

  it('reads too few, not off live, when too few first runs were decided to read either side on (DOP-56, DOP-61)', () => {
    expect(statusOf(measured(10, 1, 10, 6)).kind).toBe('too-few');
    expect(
      statusOf(measured(10, 1, 10, 6, { tasks: 3, succeeded: 0 })).kind,
    ).toBe('too-few');
    expect(statusOf(measured(10, 5, 10, 6))).toMatchObject({
      kind: 'off-live',
      shortfalls: ['discordance'],
    });
  });

  it('tracks live on the sent-back side alone at a station that sends most first runs back, when their replays fail (DOP-61)', () => {
    expect(
      statusOf(measured(5, 2, 30, 3, { tasks: 27, succeeded: 8 })).kind,
    ).toBe('tracks-live');
    expect(
      statusOf(measured(1, 2, 30, 3, { tasks: 27, succeeded: 8 })).kind,
    ).toBe('tracks-live');
  });

  it('decides on the accepted side alone when too few first runs were sent back and one of theirs failed (DOP-61, gate c)', () => {
    expect(
      statusOf(measured(14, 2, 10, 9, { tasks: 1, succeeded: 1 })).kind,
    ).toBe('tracks-live');
    expect(
      statusOf(measured(14, 2, 10, 9, { tasks: 1, succeeded: 2 })).kind,
    ).toBe('off-live');
  });

  it('reads off live both ways: a judge stricter than the team fails accepted work, a looser one passes sent-back work (DOP-61)', () => {
    expect(
      statusOf(measured(8, 2, 10, 10, { tasks: 5, succeeded: 0 })),
    ).toMatchObject({ kind: 'off-live', shortfalls: ['success'] });
    expect(
      statusOf(measured(5, 2, 30, 3, { tasks: 27, succeeded: 30 })),
    ).toMatchObject({ kind: 'off-live', shortfalls: ['sent-back'] });
  });
});

// tp-a Implementation, calibration 862f2c8b: accepted 12 of 18, sent back 0 of 18, A/A 4 of 18 tasks.
const TP_A = measured(12, 4, 18, 9, { tasks: 9, succeeded: 0 });

describe('a reading that misses its bar within sampling error (DOP-49)', () => {
  it('reads tp-a’s 862f2c8b borderline on both figures it misses, not off live', () => {
    expect(statusOf(TP_A)).toMatchObject({
      kind: 'borderline',
      shortfalls: ['success', 'discordance'],
      borderlines: [
        { figure: 'success', count: 12, of: 18 },
        { figure: 'discordance', count: 4, of: 18 },
      ],
    });
  });

  it('reads off live when a figure misses its bar by more than its sampling error, even beside a borderline one', () => {
    expect(
      statusOf(measured(4, 4, 14, 8, { tasks: 6, succeeded: 4 })),
    ).toMatchObject({ kind: 'off-live' });
    expect(
      statusOf(measured(12, 9, 18, 9, { tasks: 9, succeeded: 0 })),
    ).toMatchObject({
      kind: 'off-live',
      shortfalls: ['success', 'discordance'],
    });
  });

  it('first grows a borderline reading, then lets a search go with its caveat', () => {
    const caveat = {
      kind: 'replay-borderline',
      borderlines: [
        { figure: 'success', count: 12, of: 18 },
        { figure: 'discordance', count: 4, of: 18 },
      ],
      unreachedRuns: 0,
      conflictOnlyRuns: 0,
      unattributedRuns: 0,
      minSuccess: 0.7,
      maxSentBackSuccess: 0.3,
      maxDiscordance: 0.2,
    };

    expect(
      calibrationGateOf(statusOf(TP_A), REFUSING, 18, false, undefined, true),
    ).toEqual({ kind: 'calibrating' });
    expect(
      calibrationGateOf(statusOf(TP_A, null, MEASURING), REFUSING, 18),
    ).toEqual({ kind: 'calibrating' });
    expect(calibrationGateOf(statusOf(TP_A), REFUSING, 18)).toEqual({
      kind: 'go',
      warning: caveat,
    });
    expect(
      calibrationGateOf(statusOf(TP_A), WARNING, 18, false, undefined, true),
    ).toEqual({ kind: 'go', warning: caveat });
  });

  it('lets a seed whose reading is borderline go on with its search', () => {
    expect(stopsSearch(TP_A, REFUSING, 'change')).toBe(false);
  });
});

describe('whether a search’s seed calibrates (R11-P3-31)', () => {
  const SET = { id: ReplaySetId.of('set_1'), changedAt: NOW };
  const tracking = statusOf(measured(14, 2));

  it('reuses a deciding reading of the set, read since its runs last changed, rather than buying it again', () => {
    expect(seedCalibrates(true, tracking, SET)).toBe(false);
  });

  it('calibrates once the set changed after the reading, or the reading is of another set', () => {
    expect(
      seedCalibrates(true, tracking, {
        ...SET,
        changedAt: new Date(NOW.getTime() + 1),
      }),
    ).toBe(true);
    expect(
      seedCalibrates(true, tracking, { ...SET, id: ReplaySetId.of('set_2') }),
    ).toBe(true);
  });

  it('calibrates when no reading decides yet, and never when none is wanted', () => {
    expect(seedCalibrates(true, statusOf(null, null), SET)).toBe(true);
    expect(seedCalibrates(true, statusOf(null, measured(20, 0)), SET)).toBe(
      true,
    );
    expect(seedCalibrates(true, statusOf(measured(9, 0, 9)), SET)).toBe(true);
    expect(seedCalibrates(true, statusOf(measured(6, 2)), SET)).toBe(true);
    expect(seedCalibrates(true, null, SET)).toBe(true);
    expect(seedCalibrates(false, statusOf(null, null), SET)).toBe(false);
  });
});

describe('calibrationGateOf', () => {
  const OFF_LIVE = {
    kind: 'replay-off-live',
    shortfalls: ['success'],
    success: 0.3,
    discordance: 0.2,
    runs: 20,
    succeeded: 6,
    pairedTasks: 10,
    sentBackRuns: 0,
    sentBackSucceeded: 0,
    sentBackMeasure: 'replays',
    uncorrectedTasks: 10,
    sentBackTasks: 0,
    sidesRead: ['accepted'],
    missedClaims: [],
    referenceMisses: 0,
    unreachedRuns: 0,
    conflictOnlyRuns: 0,
    unattributedRuns: 0,
    minSuccess: 0.7,
    maxSentBackSuccess: 0.3,
    maxDiscordance: 0.2,
    minSideTasks: 5,
  };

  it('lets a search measure its own when there is no reading, and refuses one off live', () => {
    expect(calibrationGateOf(statusOf(null, null), REFUSING, 30)).toEqual({
      kind: 'go',
      warning: null,
    });
    expect(calibrationGateOf(statusOf(measured(14, 2)), REFUSING, 30)).toEqual({
      kind: 'go',
      warning: null,
    });
    expect(calibrationGateOf(statusOf(measured(6, 2)), REFUSING, 30)).toEqual({
      kind: 'refused',
      warning: OFF_LIVE,
    });
  });

  it('refuses once a replay paired too few tasks, or the set has too few, instead of seeding again', () => {
    expect(
      calibrationGateOf(statusOf(measured(9, 0, 6)), REFUSING, 30),
    ).toEqual({
      kind: 'refused',
      warning: {
        kind: 'replay-uncalibrated',
        pairedTasks: 6,
        minTasks: 10,
        minSideTasks: 5,
        tasks: 30,
        uncorrectedTasks: 30,
        sentBackTasks: 0,
        measured: true,
        question: 'change',
        conflictOnlyRuns: 0,
        unattributedRuns: 0,
      },
    });
    expect(calibrationGateOf(statusOf(null, null), REFUSING, 8)).toMatchObject({
      kind: 'refused',
      warning: { kind: 'replay-uncalibrated', tasks: 8, measured: false },
    });
  });

  it('reads a pooled reading of 6 tasks paired twice as too few, and says 6 (DOP-78)', () => {
    const pooled = StationCalibration.measured({
      station: STATION,
      setId: ReplaySetId.of('set_1'),
      fingerprint: LIVE_FINGERPRINT,
      rubricVersion: null,
      replayId: ReplayId.of('replay_1'),
      figures: figuresOf({
        runs: 24,
        succeeded: 24,
        pairedTasks: 12,
        distinctPairedTasks: 6,
        uncorrectedTasks: 6,
        discordantTasks: 0,
      }),
      at: NOW,
    });

    expect(statusOf(pooled).kind).toBe('too-few');
    expect(calibrationGateOf(statusOf(pooled), REFUSING, 30)).toMatchObject({
      kind: 'refused',
      warning: { kind: 'replay-uncalibrated', pairedTasks: 6, measured: true },
    });
    expect(measuredAaOf(statusOf(pooled), REFUSING)).toBeNull();
  });

  it('samples the A/A of a pooled reading on its distinct tasks (DOP-78)', () => {
    const pooled = StationCalibration.measured({
      station: STATION,
      setId: ReplaySetId.of('set_1'),
      fingerprint: LIVE_FINGERPRINT,
      rubricVersion: null,
      replayId: ReplayId.of('replay_1'),
      figures: figuresOf({
        runs: 40,
        succeeded: 40,
        pairedTasks: 20,
        distinctPairedTasks: 10,
        uncorrectedTasks: 10,
        discordantTasks: 6,
      }),
      at: NOW,
    });

    expect(measuredAaOf(statusOf(pooled), REFUSING)).toEqual({
      count: 6,
      of: 20,
      samples: 10,
    });
  });

  it('refuses to seed a set whose first runs leave neither side enough tasks (DOP-56, DOP-61)', () => {
    const sides = (uncorrectedTasks: number, sentBackTasks: number) => ({
      uncorrectedTasks,
      sentBackTasks,
    });

    expect(
      calibrationGateOf(statusOf(null, null), REFUSING, 30, false, sides(7, 2)),
    ).toEqual({
      kind: 'refused',
      warning: {
        kind: 'replay-uncalibrated',
        pairedTasks: 0,
        minTasks: 10,
        minSideTasks: 5,
        tasks: 30,
        uncorrectedTasks: 7,
        sentBackTasks: 2,
        measured: false,
        question: 'change',
        conflictOnlyRuns: 0,
        unattributedRuns: 0,
      },
    });
    expect(
      calibrationGateOf(
        statusOf(measured(5, 0, 6)),
        REFUSING,
        30,
        true,
        sides(4, 4),
      ).kind,
    ).toBe('refused');
    expect(
      calibrationGateOf(
        statusOf(measured(14, 2)),
        REFUSING,
        30,
        false,
        sides(7, 0),
      ),
    ).toEqual({ kind: 'go', warning: null });
    expect(
      calibrationGateOf(
        statusOf(null, null),
        REFUSING,
        30,
        false,
        sides(3, 27),
      ),
    ).toEqual({ kind: 'go', warning: null });
  });

  it('lets the seed measure a reading of too few tasks again once the set it read changed and has enough tasks', () => {
    const tooFew = statusOf(measured(5, 0, 6));

    expect(calibrationGateOf(tooFew, REFUSING, 30, true)).toEqual({
      kind: 'go',
      warning: null,
    });
    expect(calibrationGateOf(tooFew, REFUSING, 30, false).kind).toBe('refused');
    expect(calibrationGateOf(tooFew, REFUSING, 8, true).kind).toBe('refused');
    expect(
      calibrationGateOf(
        statusOf(measured(5, 0, 6), null, MEASURING),
        REFUSING,
        30,
        true,
      ).kind,
    ).toBe('calibrating');
    expect(
      calibrationGateOf(statusOf(measured(6, 2)), REFUSING, 30, true).kind,
    ).toBe('refused');
  });

  it('waits while another replay measures it', () => {
    expect(
      calibrationGateOf(
        statusOf(measured(6, 2), null, MEASURING),
        REFUSING,
        30,
      ),
    ).toEqual({ kind: 'calibrating' });
    expect(
      calibrationGateOf(
        statusOf(measured(14, 2), null, MEASURING),
        REFUSING,
        30,
      ).kind,
    ).toBe('go');
  });

  it('only warns when the standard warns', () => {
    expect(calibrationGateOf(statusOf(measured(6, 2)), WARNING, 30)).toEqual({
      kind: 'go',
      warning: OFF_LIVE,
    });
    expect(
      calibrationGateOf(statusOf(null, null, MEASURING), WARNING, 30),
    ).toEqual({ kind: 'go', warning: null });
  });
});

describe('stopsSearch', () => {
  it('stops a search whose seed leaves no reading that tracks live, when the standard refuses', () => {
    expect(stopsSearch(measured(6, 2), REFUSING, 'change')).toBe(true);
    expect(stopsSearch(measured(9, 0, 6), REFUSING, 'change')).toBe(true);
    expect(stopsSearch(measured(14, 2), REFUSING, 'change')).toBe(false);
    expect(
      stopsSearch(
        measured(1, 2, 30, 3, { tasks: 27, succeeded: 30 }),
        REFUSING,
        'change',
      ),
    ).toBe(true);
    expect(stopsSearch(measured(6, 2), WARNING, 'change')).toBe(false);
  });
});

describe('the reading a judge proposal looks at (DOP-71)', () => {
  it('reads a borderline station’s shortfalls, as an off-live one’s', () => {
    expect(settledReadingOf(statusOf(TP_A))?.shortfalls).toEqual([
      'success',
      'discordance',
    ]);
    expect(settledReadingOf(statusOf(measured(6, 2)))?.shortfalls).toEqual([
      'success',
    ]);
  });

  it('reads no shortfall on a station that tracks live or reads too few tasks, whose judge may still disagree with itself', () => {
    expect(settledReadingOf(statusOf(measured(14, 2)))?.shortfalls).toEqual([]);
    expect(settledReadingOf(statusOf(measured(9, 0, 9)))?.shortfalls).toEqual(
      [],
    );
  });

  it('waits while the station is measured again, and reads nothing without a current reading', () => {
    expect(
      settledReadingOf(statusOf(measured(6, 2), measured(6, 2), MEASURING)),
    ).toBeNull();
    expect(settledReadingOf(statusOf(null, measured(20, 0)))).toBeNull();
  });
});

describe('searchCaveatOf (DOP-73)', () => {
  const AGENT = FINGERPRINT;
  const live = { fingerprint: FINGERPRINT, agentFingerprint: AGENT };
  const readUnder = (agentFingerprint: typeof AGENT | null) =>
    StationCalibration.measured({
      station: STATION,
      setId: ReplaySetId.of('set_1'),
      fingerprint: LIVE_FINGERPRINT,
      agentFingerprint,
      rubricVersion: null,
      replayId: ReplayId.of('replay_1'),
      figures: figuresOf({
        runs: 20,
        succeeded: 20,
        pairedTasks: 10,
        uncorrectedTasks: 10,
        discordantTasks: 0,
      }),
      at: NOW,
    });

  it('says a reading of the same agent under another judge was taken under the previous judge', () => {
    expect(
      searchCaveatOf(statusOf(null, readUnder(AGENT)), REFUSING, live),
    ).toEqual({ kind: 'replay-previous-judge', measuredAt: NOW });
  });

  it('says a config without a reading of its own that tracks live is not calibrated', () => {
    expect(searchCaveatOf(statusOf(null, null), REFUSING, live)).toEqual({
      kind: 'replay-unread',
    });
    expect(
      searchCaveatOf(statusOf(null, readUnder(null)), REFUSING, live),
    ).toEqual({ kind: 'replay-unread' });
    expect(searchCaveatOf(statusOf(measured(9, 0, 9)), REFUSING, live)).toEqual(
      { kind: 'replay-unread' },
    );
  });

  it('keeps the borderline caveat, and says nothing of a reading that tracks live', () => {
    expect(searchCaveatOf(statusOf(TP_A), REFUSING, live)).toMatchObject({
      kind: 'replay-borderline',
    });
    expect(
      searchCaveatOf(statusOf(measured(14, 2)), REFUSING, live),
    ).toBeNull();
  });
});

describe('searchabilityCaveatOf (DOP-74)', () => {
  const live = { fingerprint: LIVE_FINGERPRINT, agentFingerprint: FINGERPRINT };

  it('keeps the borderline caveat while the reading waits to grow on more tasks', () => {
    const status = statusOf(TP_A);

    expect(
      searchabilityCaveatOf(
        calibrationGateOf(status, REFUSING, 18, false, undefined, true),
        status,
        REFUSING,
        live,
      ),
    ).toMatchObject({
      caveat: { kind: 'replay-borderline' },
      progress: 'growing',
    });
  });

  it('says a station without a reading is not calibrated while its calibration measures', () => {
    const status = statusOf(null, null, MEASURING);

    expect(
      searchabilityCaveatOf(
        calibrationGateOf(status, REFUSING, 10),
        status,
        REFUSING,
        live,
      ),
    ).toEqual({ caveat: { kind: 'replay-unread' }, progress: 'measuring' });
  });

  it('says the calibration is paused rather than under way or still to come, and that a running one measures', () => {
    const near = statusOf(TP_A);
    const growing = calibrationGateOf(
      near,
      REFUSING,
      18,
      false,
      undefined,
      true,
    );
    const unread = statusOf(null);
    const measuring = statusOf(null, null, MEASURING);
    const progressOf = (
      gate: typeof growing,
      status: typeof near,
      paused: boolean,
    ) => searchabilityCaveatOf(gate, status, REFUSING, live, paused)?.progress;

    expect(progressOf(growing, near, true)).toBe('paused');
    expect(
      progressOf(calibrationGateOf(unread, REFUSING, 10), unread, true),
    ).toBe('paused');
    expect(
      progressOf(calibrationGateOf(measuring, REFUSING, 10), measuring, true),
    ).toBe('measuring');
  });

  it('says nothing once searches are refused, or of a reading that tracks live', () => {
    const offLive = statusOf(measured(4, 4, 14, 8, { tasks: 6, succeeded: 4 }));
    const tracking = statusOf(measured(14, 2));

    expect(
      searchabilityCaveatOf(
        calibrationGateOf(offLive, REFUSING, 14),
        offLive,
        REFUSING,
        live,
      ),
    ).toBeNull();
    expect(
      searchabilityCaveatOf(
        calibrationGateOf(tracking, REFUSING, 10),
        tracking,
        REFUSING,
        live,
      ),
    ).toBeNull();
  });
});

describe('patternNoiseGateOf (DOP-72)', () => {
  const noise = { inside: { count: 4, of: 4 }, outside: { count: 0, of: 8 } };
  const offOnNoise = calibrationGateOf(statusOf(measured(20, 5)), REFUSING, 10);

  it('lets a pattern search go with the noise stated when it sits on the pattern’s tasks', () => {
    expect(offOnNoise).toMatchObject({
      kind: 'refused',
      warning: { shortfalls: ['discordance'] },
    });
    expect(patternNoiseGateOf(offOnNoise, noise, REFUSING)).toEqual({
      kind: 'go',
      warning: {
        kind: 'replay-noise-on-pattern',
        ...noise,
        maxDiscordance: 0.2,
      },
    });
    expect(patternNoiseGateOf(offOnNoise, null, REFUSING)).toBe(offOnNoise);
  });

  it('refuses whatever the noise when another figure misses its bar', () => {
    const offOnSuccess = calibrationGateOf(
      statusOf(measured(6, 5)),
      REFUSING,
      10,
    );

    expect(patternNoiseGateOf(offOnSuccess, noise, REFUSING)).toBe(
      offOnSuccess,
    );
  });
});

describe('a station judged on the handover question', () => {
  const handover = (current: StationCalibration | null) =>
    calibrationStatusOf({
      current,
      newest: current,
      measuring: null,
      standard: REFUSING,
      question: 'handover',
    });

  it('stays too few while it reads only the accepted side, which a station judged on its change tracks live on', () => {
    const acceptedOnly = measured(18, 1, 10, 10);

    expect(statusOf(acceptedOnly).kind).toBe('tracks-live');
    expect(handover(acceptedOnly).kind).toBe('too-few');
  });

  it('tracks live once its sent-back side is read and fails as it should', () => {
    expect(
      handover(measured(18, 1, 15, 10, { tasks: 5, succeeded: 2 })).kind,
    ).toBe('tracks-live');
  });

  it('is off live, never borderline, while replays of work people sent back pass too often', () => {
    const passesSentBack = measured(18, 1, 15, 10, {
      tasks: 5,
      succeeded: 4,
    });

    expect(statusOf(passesSentBack).kind).toBe('borderline');
    expect(handover(passesSentBack)).toMatchObject({
      kind: 'off-live',
      shortfalls: ['sent-back'],
    });
  });

  it('is too few, not borderline, on a figure near its bar while its sent-back side is unread', () => {
    const nearBar = measured(13, 1, 10, 10);

    expect(statusOf(nearBar).kind).toBe('borderline');
    expect(handover(nearBar).kind).toBe('too-few');
  });

  it('refuses to calibrate, and says so, until people sent back enough of its first runs', () => {
    const sides = { uncorrectedTasks: 24, sentBackTasks: 0 };

    expect(
      calibrationGateOf(
        handover(null),
        REFUSING,
        24,
        false,
        sides,
        false,
        'handover',
      ),
    ).toEqual({
      kind: 'refused',
      warning: {
        kind: 'replay-uncalibrated',
        pairedTasks: 0,
        minTasks: 10,
        minSideTasks: 5,
        tasks: 24,
        uncorrectedTasks: 24,
        sentBackTasks: 0,
        measured: false,
        question: 'handover',
        conflictOnlyRuns: 0,
        unattributedRuns: 0,
      },
    });
    expect(
      calibrationGateOf(
        statusOf(null, null),
        REFUSING,
        24,
        false,
        sides,
        false,
        'change',
      ),
    ).toEqual({ kind: 'go', warning: null });
  });

  it('stops a search whose seed read no sent-back side', () => {
    expect(stopsSearch(measured(18, 1, 10, 10), REFUSING, 'handover')).toBe(
      true,
    );
    expect(stopsSearch(measured(18, 1, 10, 10), REFUSING, 'change')).toBe(
      false,
    );
  });
});

describe('gate (c) in the calibration status (R11, Leon)', () => {
  // An own-work reading: each sent-back task judged once.
  const reading = (
    accepted: number,
    sentBack: number,
    sentBackPassed: number,
  ) =>
    StationCalibration.measured({
      station: STATION,
      setId: ReplaySetId.of('set_1'),
      fingerprint: LIVE_FINGERPRINT,
      rubricVersion: null,
      replayId: ReplayId.of('replay_1'),
      figures: figuresOf({
        runs: accepted * 2,
        succeeded: accepted * 2,
        pairedTasks: accepted,
        uncorrectedTasks: accepted,
        discordantTasks: 0,
        sentBackRuns: sentBack,
        sentBackSucceeded: sentBackPassed,
        sentBackTasks: sentBack,
        sentBackMeasure: 'own-work',
        missedClaims: [],
      }),
      at: NOW,
    });
  const status = (
    calibration: StationCalibration,
    question: 'change' | 'handover' = 'change',
  ) =>
    calibrationStatusOf({
      current: calibration,
      newest: calibration,
      measuring: null,
      standard: REFUSING,
      question,
    });

  it('refuses the r11-b reading, accepted 43 of 43 and sent-back 2 of 2, off live on the sent-back side', () => {
    const r11b = reading(43, 2, 2);

    expect(status(r11b)).toMatchObject({
      kind: 'off-live',
      shortfalls: ['sent-back'],
    });
    expect(stopsSearch(r11b, REFUSING, 'change')).toBe(true);
    expect(calibrationGateOf(status(r11b), REFUSING, 50)).toMatchObject({
      kind: 'refused',
      warning: {
        kind: 'replay-off-live',
        shortfalls: ['sent-back'],
        sidesRead: ['accepted'],
        sentBackSucceeded: 2,
        sentBackRuns: 2,
      },
    });
  });

  it('tracks live on the accepted side alone with none read, or one of two failing', () => {
    expect(status(reading(43, 0, 0)).kind).toBe('tracks-live');
    expect(status(reading(43, 2, 1)).kind).toBe('tracks-live');
  });

  it('reads 5 or more sent-back tasks by the bar', () => {
    expect(status(reading(43, 5, 1)).kind).toBe('tracks-live');
    expect(status(reading(43, 5, 5))).toMatchObject({
      kind: 'off-live',
      shortfalls: ['sent-back'],
    });
  });

  it('leaves a handover station with too few sent-back tasks too few, as before', () => {
    expect(status(reading(43, 2, 2), 'handover').kind).toBe('too-few');
  });
});
