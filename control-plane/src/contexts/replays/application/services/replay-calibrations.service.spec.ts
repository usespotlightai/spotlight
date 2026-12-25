import {
  A_JUDGE_PROFILE,
  judgesReading,
} from '@replays/application/ports/judges.fake-spec';
import { calibrationStartRefusal } from '@replays/application/rendering/station-change-refusals';
import type { ReplayCalibrations } from '@replays/application/services/replay-calibrations.service';
import {
  calibrationsFor,
  FakeJudgedRuns,
  FakeSuppliers,
  InMemoryReplays,
  refreshingFor,
} from '@replays/application/services/replays.fake-spec';
import type { Candidate } from '@replays/domain/aggregates/candidate.aggregate';
import { OwnWorkJudgment } from '@replays/domain/aggregates/own-work-judgment.aggregate';
import { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { StationCalibration } from '@replays/domain/aggregates/station-calibration.aggregate';
import { ReplayEnded } from '@replays/domain/events/replay-ended.event';
import {
  aSearch,
  aSet,
  BY,
  candidateOf,
  endOf,
  FINGERPRINT,
  later,
  LIVE_FINGERPRINT,
  measuresOf,
  NOW,
  PASSED,
  REFERENCE_MET,
  replayedAs,
  replayFor,
  runIds,
  SEARCH_ID,
  slots,
  STATION,
} from '@replays/domain/replays.fake-spec';
import { figuresOf } from '@replays/domain/services/replay-calibration';
import { AcceptedReference } from '@replays/domain/value-objects/accepted-reference.vo';
import { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import { CandidateScoring } from '@replays/domain/value-objects/candidate-scoring.vo';
import { CeilingRaise } from '@replays/domain/value-objects/ceiling-raise.vo';
import { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import { RubricVersion } from '@replays/domain/value-objects/rubric-version.vo';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import { SetUsers } from '@replays/domain/value-objects/set-users.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { A_TEAM_JUDGE } from '@replays/domain/value-objects/team-judge.fake-spec';
import {
  type JudgeReading,
  TeamJudge,
} from '@replays/domain/value-objects/team-judge.vo';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const SET = aSet(12);

const LIVE = candidateOf('live');

const REFUSING = CalibrationStandard.of({});

let memory: InMemoryReplays;
let suppliers: FakeSuppliers;

const failingOn = (failing: readonly string[]) => (original: string) =>
  failing.includes(original) ? 'failed' : 'completed';

const ended = async (
  id: string,
  failing: readonly string[],
  searchId: SearchId | null = null,
) => {
  const replay = replayedAs(
    replayFor(SET, id, LIVE.id.value, null, true, 2, searchId),
    failingOn(failing),
  );

  await memory.replayRepository.add(replay);

  return replay;
};

const verdictOf = (passes: boolean) =>
  JudgeVerdict.of({
    reference: passes,
    claimResults: [],
    claims: [],
    passThreshold: 1,
    model: 'judge/model',
    reasons: [],
    guidance: null,
  });

// The judge's verdict on the own work of first runs people sent back, as the replay asked for it: it passes those named.
const ownWorkJudged = async (
  replayId: string,
  originals: readonly string[],
  passing: readonly string[] = [],
) => {
  for (const each of originals) {
    await memory.ownWorkRepository.add(
      OwnWorkJudgment.requested({
        replayId: ReplayId.of(replayId),
        workspaceId: STATION.workspaceId,
        original: RunId.of(each),
        taskId: TaskId.of(each.replace('original_', 'task_')),
        reference: AcceptedReference.of({
          run: RunId.of(`accepted_${each}`),
          stacks: [],
        }),
        checks: null,
        at: NOW,
      }).judged(verdictOf(passing.includes(each))),
    );
  }
};

const endedOf = (replayId: string, searchId: SearchId | null = null) =>
  new ReplayEnded(
    ReplayId.of(replayId),
    STATION.workspaceId,
    searchId,
    'finished',
  );

beforeEach(async () => {
  memory = new InMemoryReplays();
  suppliers = new FakeSuppliers();
  await memory.setRepository.add(SET);
  await memory.candidateRepository.add(LIVE);
});

describe('ReplayCalibrations', () => {
  it('sizes gate (b) at the most A/A discordance the standard allows, marked assumed, while nothing is measured (R10-30)', () => {
    const sizing = calibrationsFor(memory, suppliers, REFUSING).controlSizingOf(
      null,
      0.25,
      { candidate: 2, seed: 2 },
    );

    expect(sizing).toMatchObject({ discordance: 0.2, assumed: true });
  });

  it('keeps the reading of a whole-set live replay run twice once it ends, for its config and rubric', async () => {
    await ended('replay_live', ['original_0', 'original_1']);

    await calibrationsFor(memory, suppliers, REFUSING).replayEnded(
      endedOf('replay_live'),
    );

    const [kept] = memory.calibrations.values();

    expect(memory.calibrations.size).toBe(1);
    expect(kept.fingerprint.equals(LIVE.fingerprint)).toBe(true);
    expect(kept.agentFingerprint?.equals(FINGERPRINT)).toBe(true);
    expect(kept.rubricVersion).toBeNull();
    expect(kept.figures).toMatchObject({
      runs: 24,
      succeeded: 20,
      pairedTasks: 12,
      discordantTasks: 0,
    });
  });

  it('reads success only on tasks people accepted without a correction, in the kept reading and the fold alike (DOP-56)', async () => {
    suppliers.corrections.corrected.add('original_0');
    suppliers.corrections.corrected.add('original_1');
    await ended('replay_live', ['original_0', 'original_1']);

    const calibrations = calibrationsFor(memory, suppliers, REFUSING);
    const folded = await calibrations.statusOf(SET);

    await calibrations.replayEnded(endedOf('replay_live'));

    const [kept] = memory.calibrations.values();
    const figures = {
      runs: 20,
      succeeded: 20,
      uncorrectedTasks: 10,
      pairedTasks: 12,
      discordantTasks: 0,
    };

    expect(kept.figures).toMatchObject(figures);
    expect(folded).toMatchObject({
      kind: 'tracks-live',
      calibration: { figures },
    });
  });

  it('reads neither figure on a later round of a task at the station, which an old replay of the set still holds (DOP-60)', async () => {
    suppliers.insights.laterRuns.set('original_0', 2);
    suppliers.insights.laterRuns.set('original_1', 4);
    await ended('replay_live', ['original_0', 'original_1']);

    const calibrations = calibrationsFor(memory, suppliers, REFUSING);
    const folded = await calibrations.statusOf(SET);

    await calibrations.replayEnded(endedOf('replay_live'));

    const [kept] = memory.calibrations.values();
    const figures = {
      runs: 20,
      succeeded: 20,
      uncorrectedTasks: 10,
      pairedTasks: 10,
      discordantTasks: 0,
    };

    expect(kept.figures).toMatchObject(figures);
    expect(folded).toMatchObject({ calibration: { figures } });
  });

  it('decides on the accepted side alone when too few first runs were sent back, and says it read that side (DOP-56, DOP-61)', async () => {
    for (const each of [0, 1, 2]) {
      suppliers.corrections.corrected.add(`original_${each}`);
    }
    await ended('replay_live', ['original_0', 'original_1', 'original_2']);
    await ownWorkJudged('replay_live', [
      'original_0',
      'original_1',
      'original_2',
    ]);

    expect(
      await calibrationsFor(memory, suppliers, REFUSING).statusOf(SET),
    ).toMatchObject({
      kind: 'tracks-live',
      calibration: {
        figures: {
          uncorrectedTasks: 9,
          success: 1,
          sentBackTasks: 3,
          sentBackRuns: 3,
          sentBackSuccess: 0,
          sentBackMeasure: 'own-work',
        },
      },
    });
  });

  it('calibrates a station that sends most first runs back on those alone, once the judge fails their own work (DOP-61, R11-P3-18)', async () => {
    const sentBack = [...Array(9).keys()].map((each) => `original_${each}`);

    for (const each of sentBack) {
      suppliers.corrections.corrected.add(each);
    }
    await ended('replay_live', sentBack);
    await ownWorkJudged('replay_live', sentBack);

    expect(
      await calibrationsFor(memory, suppliers, REFUSING).statusOf(SET),
    ).toMatchObject({
      kind: 'tracks-live',
      calibration: {
        figures: { uncorrectedTasks: 3, sentBackTasks: 9, sentBackSuccess: 0 },
      },
    });
  });

  it('reads off live when the judge passes the own work of first runs people sent back (DOP-61, R11-P3-18)', async () => {
    const sentBack = [...Array(9).keys()].map((each) => `original_${each}`);

    for (const each of sentBack) {
      suppliers.corrections.corrected.add(each);
    }
    await ended('replay_live', ['original_0']);
    await ownWorkJudged('replay_live', sentBack, sentBack.slice(1));

    expect(
      await calibrationsFor(memory, suppliers, REFUSING).statusOf(SET),
    ).toMatchObject({
      kind: 'off-live',
      shortfalls: ['sent-back'],
      calibration: { figures: { sentBackRuns: 9, sentBackSucceeded: 8 } },
    });
  });

  it('tracks live when replays of work people sent back succeed but the judge fails the work itself (R11-P3-18)', async () => {
    // r11-a Implementation: replays of conflict and CHANGELOG send-backs succeeded, and the judge was right that they did.
    const sentBack = [...Array(9).keys()].map((each) => `original_${each}`);

    for (const each of sentBack) {
      suppliers.corrections.corrected.add(each);
    }
    await ended('replay_live', []);
    await ownWorkJudged('replay_live', sentBack, ['original_0']);

    expect(
      await calibrationsFor(memory, suppliers, REFUSING).statusOf(SET),
    ).toMatchObject({
      kind: 'tracks-live',
      calibration: {
        figures: {
          sentBackRuns: 9,
          sentBackSucceeded: 1,
          sentBackMeasure: 'own-work',
        },
      },
    });
  });

  it('reads the reading again when the judge’s verdict on own work comes in after its replay ended (R11-P3-18)', async () => {
    const sentBack = [...Array(9).keys()].map((each) => `original_${each}`);

    for (const each of sentBack) {
      suppliers.corrections.corrected.add(each);
    }
    await ended('replay_live', []);
    const calibrations = calibrationsFor(memory, suppliers, REFUSING);

    await calibrations.replayEnded(endedOf('replay_live'));
    expect([...memory.calibrations.values()][0]?.figures.sentBackRuns).toBe(0);

    await ownWorkJudged('replay_live', sentBack);
    await calibrations.ownWorkJudged(ReplayId.of('replay_live'));

    expect([...memory.calibrations.values()][0]?.figures).toMatchObject({
      sentBackRuns: 9,
      sentBackSucceeded: 0,
    });
  });

  it('reads too few rather than off live when too few first runs were decided either way (DOP-56, DOP-60)', async () => {
    for (const each of Array(8).keys()) {
      suppliers.insights.laterRuns.set(`original_${each}`, 2);
    }
    await ended('replay_live', ['original_8']);

    expect(
      await calibrationsFor(memory, suppliers, REFUSING).statusOf(SET),
    ).toMatchObject({
      kind: 'too-few',
      calibration: { figures: { uncorrectedTasks: 4, sentBackTasks: 0 } },
    });
  });

  it('keeps the pass threshold the verdicts on the accepted tasks point to, beside the one the judge used', async () => {
    const claims = ['Does the task.', 'Says what it tested.'];

    await memory.replayRepository.add(
      replayedAs(
        replayFor(SET, 'replay_live', LIVE.id.value, null, true, 2),
        () => 'completed',
        1,
        'USD',
        (original) =>
          JudgeVerdict.of({
            reference: true,
            claimResults: [
              true,
              !['original_0', 'original_1'].includes(original),
            ],
            claims,
            passThreshold: 1,
            model: 'judge/model',
            reasons: [],
            guidance: null,
          }),
      ),
    );

    await calibrationsFor(memory, suppliers, REFUSING).replayEnded(
      endedOf('replay_live'),
    );

    const [kept] = memory.calibrations.values();

    expect(kept.figures).toMatchObject({ runs: 24, succeeded: 20 });
    expect(kept.passRule).toEqual({
      claims: 2,
      matchedRuns: 24,
      claimsMet: [24, 20],
      passThreshold: 0.5,
      succeededAtThreshold: 24,
    });
  });

  it('reads every calibration of a config together, so a later one adds to the reading instead of replacing it (DOP-77)', async () => {
    const calibrations = calibrationsFor(memory, suppliers, REFUSING);

    await ended(
      'replay_first',
      Array.from({ length: 6 }, (_, at) => `original_${at}`),
    );
    await calibrations.replayEnded(endedOf('replay_first'));
    await ended('replay_second', [], SEARCH_ID);
    await calibrations.replayEnded(endedOf('replay_second', SEARCH_ID));

    const [kept] = memory.calibrations.values();

    expect(memory.calibrations.size).toBe(1);
    expect(kept.figures).toMatchObject({
      runs: 48,
      succeeded: 36,
      pairedTasks: 24,
      discordantTasks: 0,
      uncorrectedTasks: 12,
    });
    expect(await calibrations.statusOf(SET)).toMatchObject({
      kind: 'tracks-live',
    });
  });

  it('leaves out a reading of runs the set no longer holds (DOP-77)', async () => {
    const calibrations = calibrationsFor(memory, suppliers, REFUSING);

    await memory.replayRepository.add(
      replayedAs(
        replayFor(aSet(14), 'replay_wider', LIVE.id.value, null, true, 2, null),
        failingOn(['original_0', 'original_1']),
      ),
    );
    await ended('replay_now', []);
    await calibrations.replayEnded(endedOf('replay_now'));

    expect([...memory.calibrations.values()][0]?.figures).toMatchObject({
      runs: 24,
      succeeded: 24,
    });
  });

  it('keeps the reading of a search seed too, and none of a replay run once', async () => {
    await ended('replay_seed', ['original_0'], SEARCH_ID);
    await memory.replayRepository.add(
      replayedAs(
        replayFor(SET, 'replay_once', LIVE.id.value, null, true, 1, null),
        () => 'completed',
      ),
    );

    const calibrations = calibrationsFor(memory, suppliers, REFUSING);

    await calibrations.replayEnded(endedOf('replay_once'));

    expect(memory.calibrations.size).toBe(0);

    await calibrations.replayEnded(endedOf('replay_seed', SEARCH_ID));

    expect(memory.calibrations.size).toBe(1);
  });

  it('reads a replay that ended before readings were kept, without writing on a read', async () => {
    await ended(
      'replay_old',
      Array.from({ length: 6 }, (_, at) => `original_${at}`),
    );

    const status = await calibrationsFor(memory, suppliers, REFUSING).statusOf(
      SET,
    );

    expect(status).toMatchObject({ kind: 'off-live', shortfalls: ['success'] });
    expect(memory.calibrations.size).toBe(0);
  });

  it('reads a reading kept only for another config as stale, and names a replay measuring it', async () => {
    await memory.calibrationRepository.add(
      StationCalibration.measured({
        station: STATION,
        setId: SET.id,
        fingerprint: LIVE_FINGERPRINT,
        rubricVersion: null,
        replayId: ReplayId.of('replay_before'),
        figures: figuresOf({
          runs: 20,
          succeeded: 20,
          pairedTasks: 10,
          uncorrectedTasks: 10,
          discordantTasks: 0,
        }),
        at: NOW,
      }),
    );
    await memory.replayRepository.add(
      replayFor(SET, 'replay_measuring', LIVE.id.value, null, true, 2, null),
    );

    expect(
      await calibrationsFor(memory, suppliers, REFUSING).statusOf(SET),
    ).toMatchObject({
      kind: 'stale',
      measuring: ReplayId.of('replay_measuring'),
    });
  });

  it('reads a replay that ended after the kept reading before its reading is kept, so a refusal cites it (DOP-50)', async () => {
    await memory.calibrationRepository.add(
      StationCalibration.measured({
        station: STATION,
        setId: SET.id,
        fingerprint: LIVE.fingerprint,
        rubricVersion: null,
        replayId: ReplayId.of('replay_before'),
        figures: figuresOf({
          runs: 33,
          succeeded: 22,
          pairedTasks: 11,
          uncorrectedTasks: 11,
          discordantTasks: 1,
        }),
        at: new Date(NOW.getTime() - 86_400_000),
      }),
    );
    await memory.replayRepository.add(
      replayedAs(
        replayFor(SET, 'replay_after', LIVE.id.value, null, true, 2, null),
        (original, repeat) =>
          repeat === 2 && Number(original.split('_')[1]) < 6
            ? 'failed'
            : 'completed',
      ),
    );

    const status = await calibrationsFor(memory, suppliers, REFUSING).statusOf(
      SET,
    );

    expect(status).toMatchObject({
      kind: 'off-live',
      shortfalls: ['discordance'],
      calibration: {
        replayId: ReplayId.of('replay_after'),
        figures: { runs: 24, succeeded: 18, discordantTasks: 6 },
      },
    });
    expect(memory.calibrations.size).toBe(1);
  });

  it('says a seed leaves the station uncalibrated only when the standard refuses and the reading falls short beyond sampling error', async () => {
    const search = aSearch({ set: SET });
    const low = await ended(
      'replay_seed',
      [
        'original_0',
        'original_1',
        'original_2',
        'original_3',
        'original_4',
        'original_5',
        'original_6',
      ],
      SEARCH_ID,
    );

    expect(
      await calibrationsFor(memory, suppliers, REFUSING).seedUncalibrated(
        search,
        [low],
      ),
    ).toEqual({
      kind: 'off-live',
      misses: [{ figure: 'success', count: 10, of: 24, bar: 0.7 }],
    });
    expect(memory.calibrations.size).toBe(0);
    expect(
      await calibrationsFor(
        memory,
        suppliers,
        CalibrationStandard.of({ refuses: false }),
      ).seedUncalibrated(search, [low]),
    ).toBeNull();
    expect(
      await calibrationsFor(
        memory,
        suppliers,
        CalibrationStandard.of({ minSuccess: 0.4 }),
      ).seedUncalibrated(search, [low]),
    ).toBeNull();
    // 14 of 24 runs on 12 tasks misses 70% within sampling error: the search goes on with a caveat (DOP-49).
    expect(
      await calibrationsFor(memory, suppliers, REFUSING).seedUncalibrated(
        search,
        [
          await ended(
            'replay_borderline',
            [
              'original_0',
              'original_1',
              'original_2',
              'original_3',
              'original_4',
            ],
            SEARCH_ID,
          ),
        ],
      ),
    ).toBeNull();
  });

  describe('a station whose accepted runs changed no file (R10)', () => {
    const SENT_BACK = [0, 1, 2, 3, 4].map((each) => `original_${each}`);
    const ON_HANDOVER = JudgeVerdict.of({
      reference: true,
      claimResults: [],
      claims: [],
      passThreshold: 1,
      model: 'judge/model',
      reasons: [],
      guidance: null,
      question: 'handover',
    });

    // The set once a refresh learns that the judge asks its replays only where they hand the task.
    const askedOnHandover = async () => {
      const set = present(await memory.setRepository.find(SET.id));

      await memory.setRepository.save(
        set.refresh(
          {
            add: [],
            remove: [],
            references: new Map(
              set.entries.map((each) => [
                each.runId.value,
                AcceptedReference.of({
                  run: each.reference.run,
                  stacks: each.reference.stacks,
                  question: 'handover',
                }),
              ]),
            ),
          },
          NOW,
          SetUsers.none(),
        ),
      );

      return present(await memory.setRepository.find(SET.id));
    };

    beforeEach(() => {
      for (const each of SENT_BACK) {
        suppliers.corrections.corrected.add(each);
      }
    });

    it('reads again a kept reading whose replays answered the question asked before', async () => {
      await ended('replay_before', SENT_BACK);
      await ownWorkJudged('replay_before', SENT_BACK);
      const calibrations = calibrationsFor(memory, suppliers, REFUSING);
      await calibrations.replayEnded(endedOf('replay_before'));

      expect((await calibrations.statusOf(SET))?.kind).toBe('tracks-live');
      expect((await calibrations.statusOf(await askedOnHandover()))?.kind).toBe(
        'stale',
      );
    });

    it('tracks live on a reading whose replays answered the handover question, its sent-back side read', async () => {
      const set = await askedOnHandover();
      const replay = replayedAs(
        replayFor(set, 'replay_after', LIVE.id.value, null, true, 2, null),
        failingOn(SENT_BACK),
        1,
        'USD',
        () => ON_HANDOVER,
      );
      await memory.replayRepository.add(replay);
      await ownWorkJudged('replay_after', SENT_BACK);
      const calibrations = calibrationsFor(memory, suppliers, REFUSING);
      await calibrations.replayEnded(endedOf('replay_after'));

      expect((await calibrations.statusOf(set))?.kind).toBe('tracks-live');
    });
  });

  describe('a borderline reading (DOP-49)', () => {
    const THRESHOLD = ReplayThreshold.of({
      maxRegressions: 0,
      ceiling: 5,
      currency: 'USD',
      minGain: 0.05,
    });

    // Ten of the set's twelve tasks: 13 of 20 runs succeed and one task's two replays disagree.
    const borderline = async () => {
      const read = replayedAs(
        replayFor(aSet(10), 'replay_live', LIVE.id.value, null, true, 2, null),
        (original, repeat) =>
          ['original_0', 'original_1', 'original_2'].includes(original) ||
          (original === 'original_3' && repeat === 1)
            ? 'failed'
            : 'completed',
      );

      await memory.replayRepository.add(read);

      return read;
    };

    const grownAs = async (
      calibrations: ReturnType<typeof calibrationsFor>,
      failing: readonly string[],
    ) => {
      const growth = [...memory.replays.values()].find(
        (each) => each.grows !== null,
      );

      if (!growth) {
        throw new Error('no replay grew the reading');
      }

      await memory.replayRepository.save(
        replayedAs(growth, failingOn(failing)),
      );
      await calibrations.replayEnded(endedOf(growth.id.value));

      return growth;
    };

    it('replays the set’s tasks it did not read, each twice by the live config, and waits for them', async () => {
      suppliers.lines.threshold = THRESHOLD;
      await borderline();

      const calibrations = calibrationsFor(memory, suppliers, REFUSING);
      const status = await calibrations.statusOf(SET);

      expect(status).toMatchObject({
        kind: 'borderline',
        borderlines: [{ figure: 'success', count: 13, of: 20 }],
      });
      expect(await calibrations.gateOf(SET, present(status))).toEqual({
        kind: 'calibrating',
      });

      const growing = present(await calibrations.grow(SET));
      const growth = present(memory.replays.get(growing.value));

      expect(growth.grows?.value).toBe('replay_live');
      expect(growth.runSubset?.map((each) => each.value)).toEqual([
        'original_10',
        'original_11',
      ]);
      expect(growth.repeats).toBe(2);
      expect(growth.searchId).toBeNull();
      expect(await calibrations.statusOf(SET)).toMatchObject({
        kind: 'borderline',
        measuring: growing,
      });
      expect(await calibrations.grow(SET)).toBeNull();
    });

    it('sizes a growth for its own tasks twice, and waits while the line’s month cannot pay for it (R11-P1-83)', async () => {
      suppliers.lines.threshold = ReplayThreshold.of({
        maxRegressions: 0,
        ceiling: 5,
        currency: 'USD',
        minGain: 0.05,
        ceilingSized: true,
      });
      suppliers.lines.search = SearchPolicy.of({
        enabled: true,
        monthlyCeiling: 1,
        currency: 'USD',
        ceiling: 10,
        ceilingOnStation: false,
        periodMilliseconds: 1,
        onAlert: true,
        cooldownMilliseconds: 1,
        agent: null,
        iterations: null,
        repeats: null,
        objective: null,
        requestsPerDay: 3,
      });
      await borderline();
      for (const replay of memory.replays.values()) {
        for (const entry of replay.entries) {
          if (entry.run) {
            // Judged before this month, so the month has all its 1 USD left.
            await memory.replaySpendRepository.record({
              workspaceId: WorkspaceId.of('workspace_1'),
              purpose: 'replays.change-judge',
              key: `change-judging:${entry.run.value}:1:1`,
              replayId: replay.id,
              lineId: replay.station.lineId,
              stationId: replay.station.stationId,
              spent: Money.of(0.25, 'USD'),
              at: new Date(0),
            });
          }
        }
      }

      const calibrations = calibrationsFor(memory, suppliers, REFUSING);

      // Its two tasks twice, each run judged twice and each original once: 10 sessions at 0.25 USD, more than the 1 USD month.
      expect(await calibrations.grow(SET)).toBeNull();

      suppliers.lines.search = null;

      const growth = present(
        memory.replays.get(present(await calibrations.grow(SET)).value),
      );

      // 4 runs at 1 USD with room for dearer runs, 6 USD, and 2.50 USD judging them.
      expect(growth.ceiling).toEqual(Money.ceiling(9, 'USD'));
    });

    it('refreshes the set before it grows a reading on it (R10)', async () => {
      suppliers.lines.threshold = THRESHOLD;
      await borderline();
      const replaysBefore = memory.replays.size;
      const refreshed: { setId: string; replays: number }[] = [];
      const calibrations = calibrationsFor(memory, suppliers, REFUSING, {
        refreshBefore: async (setId) => {
          refreshed.push({ setId: setId.value, replays: memory.replays.size });
          return true;
        },
      });

      present(await calibrations.grow(SET));

      expect(refreshed).toEqual([
        { setId: SET.id.value, replays: replaysBefore },
      ]);
    });

    it('reads the grown replays together, and tracks live once the new tasks lift success over its bar', async () => {
      suppliers.lines.threshold = THRESHOLD;
      await borderline();

      const calibrations = calibrationsFor(memory, suppliers, REFUSING);

      await calibrations.replayEnded(endedOf('replay_live'));
      await calibrations.grow(SET);

      const growth = await grownAs(calibrations, []);
      const [kept] = memory.calibrations.values();

      expect(kept.replayId.equals(growth.id)).toBe(true);
      expect(kept.figures).toMatchObject({
        runs: 24,
        succeeded: 17,
        pairedTasks: 12,
        discordantTasks: 1,
      });
      expect((await calibrations.statusOf(SET))?.kind).toBe('tracks-live');
    });

    it('reads the replays each reading grew one at a time, as one transaction’s client needs', async () => {
      suppliers.lines.threshold = THRESHOLD;
      await borderline();

      const calibrations = calibrationsFor(memory, suppliers, REFUSING);

      await calibrations.grow(SET);

      const growth = await grownAs(calibrations, []);
      const again = replayedAs(
        Replay.start({
          judge: A_TEAM_JUDGE,
          id: ReplayId.of('replay_grown_again'),
          set: SET.snapshot,
          candidate: LIVE.asReplayed,
          baseline: false,
          ceiling: Money.ceiling(5, 'USD'),
          repeats: 2,
          runSubset: growth.runSubset ?? [],
          grows: ReplayId.of('replay_live'),
          at: later(60_000),
          by: BY,
        }),
        failingOn([]),
      );

      await memory.replayRepository.add(again);

      const find = memory.replayRepository.find.bind(memory.replayRepository);
      let reading = 0;
      let most = 0;

      vi.spyOn(memory.replayRepository, 'find').mockImplementation(
        async (id) => {
          reading += 1;
          most = Math.max(most, reading);
          await new Promise((resolve) => setTimeout(resolve, 0));
          reading -= 1;

          return find(id);
        },
      );

      await calibrations.statusOf(SET);

      expect(most).toBe(1);
    });

    it('lets a search go with a caveat once no task is left to grow it on', async () => {
      suppliers.lines.threshold = THRESHOLD;
      await borderline();

      const calibrations = calibrationsFor(memory, suppliers, REFUSING);

      await calibrations.grow(SET);
      await grownAs(calibrations, ['original_10']);

      const status = present(await calibrations.statusOf(SET));

      expect(status).toMatchObject({
        kind: 'borderline',
        measuring: null,
        borderlines: [{ figure: 'success', count: 15, of: 24 }],
      });
      expect(await calibrations.gateOf(SET, status)).toMatchObject({
        kind: 'go',
        warning: { kind: 'replay-borderline' },
      });
      expect(await calibrations.grow(SET)).toBeNull();
      expect(await calibrations.caveatAt(SET.id)).toMatchObject({
        borderlines: [{ figure: 'success', count: 15, of: 24 }],
      });
    });

    it('grows no more once a person stops a growth, and lets a search go with its caveat (R11-F18)', async () => {
      suppliers.lines.threshold = THRESHOLD;
      await borderline();

      const calibrations = calibrationsFor(memory, suppliers, REFUSING);

      await calibrations.replayEnded(endedOf('replay_live'));

      const growth = present(
        memory.replays.get(present(await calibrations.grow(SET)).value),
      );

      await memory.replayRepository.save(growth.stop(NOW, BY, 'requested'));
      await calibrations.replayEnded(
        new ReplayEnded(growth.id, STATION.workspaceId, null, 'stopped'),
      );

      const status = present(await calibrations.statusOf(SET));

      expect(status).toMatchObject({ kind: 'borderline', measuring: null });
      expect(await calibrations.grow(SET)).toBeNull();
      expect(await calibrations.gateOf(SET, status)).toMatchObject({
        kind: 'go',
        warning: { kind: 'replay-borderline' },
      });
    });

    // Its first run costs all of its ceiling.
    const pausedAtCeiling = async (replay: Replay) => {
      const reserving = replay.reserving(slots(1), runIds(), NOW);
      const run = present(reserving.runsInFlight[0]);
      const paused = reserving
        .confirm(run, FINGERPRINT, NOW)
        .recordRunEnd(run, endOf('completed'))
        .recordReview(run, PASSED, null, NOW)
        .measure(run, measuresOf(replay.ceiling.amount), NOW)
        .recordVerdict(run, REFERENCE_MET, NOW);

      expect(paused.current).toBe('paused');
      await memory.replayRepository.save(paused);

      return paused;
    };

    const pausedGrowth = async (calibrations: ReplayCalibrations) =>
      pausedAtCeiling(
        present(
          memory.replays.get(present(await calibrations.grow(SET)).value),
        ),
      );

    const raised = () => {
      suppliers.lines.threshold = ReplayThreshold.of({
        maxRegressions: 0,
        ceiling: 500,
        currency: 'USD',
        minGain: 0.05,
      });
    };

    const gateOf = async (calibrations: ReplayCalibrations) =>
      calibrations.gateOf(SET, present(await calibrations.statusOf(SET)));

    const WITH_CAVEAT = { kind: 'go', warning: { kind: 'replay-borderline' } };

    it('starts no other growth while one is paused at its ceiling, and lets a search go with its caveat', async () => {
      suppliers.lines.threshold = THRESHOLD;
      await borderline();

      const calibrations = calibrationsFor(memory, suppliers, REFUSING);

      await pausedGrowth(calibrations);

      expect(await gateOf(calibrations)).toMatchObject(WITH_CAVEAT);
      expect(await calibrations.grow(SET)).toBeNull();
      expect(memory.replays.size).toBe(2);
    });

    it('keeps a growth raised during a search paused, and the reading of the search as it is', async () => {
      suppliers.lines.threshold = THRESHOLD;
      await borderline();

      const calibrations = calibrationsFor(memory, suppliers, REFUSING);
      const growth = await pausedGrowth(calibrations);

      await memory.searchRepository.add(aSearch({ set: SET }));
      expect((await calibrations.pauseOf(SET))?.pause.kind).toBe('ceiling');

      raised();

      expect((await calibrations.takeUp(growth, SET, BY)).kind).toBe('waits');
      expect(memory.replays.get(growth.id.value)?.current).toBe('paused');
      expect(await calibrations.statusOf(SET)).toMatchObject({
        measuring: null,
        borderlines: [{ figure: 'success', count: 13, of: 20 }],
      });
    });

    it('resumes a raised growth once the search is over, and counts what it reads from then on', async () => {
      suppliers.lines.threshold = THRESHOLD;
      await borderline();

      const calibrations = calibrationsFor(memory, suppliers, REFUSING);
      const growth = await pausedGrowth(calibrations);

      await memory.searchRepository.add(aSearch({ set: SET }));
      raised();
      memory.searches.clear();

      expect((await calibrations.takeUp(growth, SET, BY)).kind).toBe('resumes');
      expect(await gateOf(calibrations)).toEqual({ kind: 'calibrating' });

      await grownAs(calibrations, []);

      expect(await calibrations.statusOf(SET)).toMatchObject({
        kind: 'tracks-live',
        calibration: { figures: { runs: 24, succeeded: 17 } },
      });
    });

    it('waits for a raised growth that nothing looked at yet, and takes it up rather than let the next search go', async () => {
      suppliers.lines.threshold = THRESHOLD;
      await borderline();

      const calibrations = calibrationsFor(memory, suppliers, REFUSING);
      const growth = await pausedGrowth(calibrations);

      raised();

      expect(await gateOf(calibrations)).toEqual({ kind: 'calibrating' });
      expect(await calibrations.grow(SET)).toEqual(growth.id);
      expect(memory.replays.get(growth.id.value)?.isDispatching).toBe(true);
      expect(memory.replays.size).toBe(2);
    });

    it('asks for a raise that starts the next run, though runs cancelled at the pause cost nothing', async () => {
      suppliers.lines.threshold = THRESHOLD;
      await borderline();

      const calibrations = calibrationsFor(memory, suppliers, REFUSING);
      const growth = present(
        memory.replays.get(present(await calibrations.grow(SET)).value),
      );
      const out = growth.reserving(slots(4), runIds(), NOW);
      const [run, ...cancelled] = out.runsInFlight;
      const paused = cancelled.reduce(
        (replay, each) =>
          replay
            .recordRunEnd(each, endOf('cancelled'))
            .measure(each, measuresOf(0), NOW),
        out
          .confirm(run, FINGERPRINT, NOW)
          .recordRunEnd(run, endOf('completed'))
          .recordReview(run, PASSED, null, NOW)
          .measure(run, measuresOf(5.6), NOW)
          .recordVerdict(run, REFERENCE_MET, NOW),
      );

      expect(paused).toMatchObject({ current: 'paused', runsLeft: 3 });
      await memory.replayRepository.save(paused);

      const asked = present(await calibrations.pauseOf(SET)).pause;

      if (asked.kind !== 'ceiling') {
        throw new Error(`it waits for ${asked.kind}`);
      }

      suppliers.lines.threshold = ReplayThreshold.of({
        maxRegressions: 0,
        ceiling: asked.raiseTo.amount,
        currency: 'USD',
        minGain: 0.05,
      });

      expect(await calibrations.grow(SET)).toEqual(growth.id);

      const resumed = present(memory.replays.get(growth.id.value));

      expect(resumed.ceilingReachedAt(NOW).current).toBe('queued');
      expect(
        resumed.reserving(slots(1), () => RunId.of('run_next'), NOW)
          .runsInFlight,
      ).toHaveLength(1);
    });

    it('waits for a paused growth whose last run is still out, as it finishes without a raise', async () => {
      suppliers.lines.threshold = THRESHOLD;
      await borderline();

      const calibrations = calibrationsFor(memory, suppliers, REFUSING);
      const growth = present(
        memory.replays.get(present(await calibrations.grow(SET)).value),
      );
      const out = growth.reserving(slots(2), runIds(), NOW);
      const [run, last] = out.runsInFlight;
      const paused = out
        .confirm(run, FINGERPRINT, NOW)
        .confirm(last, FINGERPRINT, NOW)
        .recordRunEnd(run, endOf('completed'))
        .recordReview(run, PASSED, null, NOW)
        .measure(run, measuresOf(growth.ceiling.amount), NOW)
        .recordVerdict(run, REFERENCE_MET, NOW);

      expect(paused.current).toBe('paused');
      await memory.replayRepository.save(paused);

      expect(await gateOf(calibrations)).toEqual({ kind: 'calibrating' });
      expect(await calibrations.grow(SET)).toBeNull();
    });

    it('says a raised growth waits for the search that measures the station', async () => {
      suppliers.lines.threshold = THRESHOLD;
      await borderline();

      const calibrations = calibrationsFor(memory, suppliers, REFUSING);

      await pausedGrowth(calibrations);
      raised();
      await memory.searchRepository.add(aSearch({ set: SET }));

      expect(await calibrations.pauseOf(SET)).toMatchObject({
        pause: { kind: 'search' },
        searching: true,
      });
    });

    const pausedInFull = async (candidate: Candidate) => {
      const full = Replay.start({
        judge: A_TEAM_JUDGE,
        id: ReplayId.of('replay_full'),
        set: SET.snapshot,
        candidate: candidate.asReplayed,
        baseline: false,
        ceiling: Money.ceiling(5, 'USD'),
        repeats: 2,
        calibration: true,
        at: NOW,
        by: BY,
      });

      await memory.replayRepository.add(full);

      return pausedAtCeiling(full);
    };

    it('starts no growth while a calibration of all the tasks is paused at its ceiling, and lets a search go with its caveat', async () => {
      suppliers.lines.threshold = THRESHOLD;
      await borderline();
      await pausedInFull(LIVE);

      const calibrations = calibrationsFor(memory, suppliers, REFUSING);

      expect(await gateOf(calibrations)).toMatchObject(WITH_CAVEAT);
      expect(await calibrations.grow(SET)).toBeNull();
    });

    it('grows a reading beside a paused calibration of an older config', async () => {
      const older = candidateOf(
        'live',
        'candidate_older',
        null,
        null,
        StationFingerprint.of('f'.repeat(64)),
      );

      suppliers.lines.threshold = THRESHOLD;
      await borderline();
      await memory.candidateRepository.add(older);
      await pausedInFull(older);

      const calibrations = calibrationsFor(memory, suppliers, REFUSING);

      expect(await gateOf(calibrations)).toEqual({ kind: 'calibrating' });
      expect(await calibrations.grow(SET)).not.toBeNull();
    });

    it('grows a reading beside a paused calibration of an older judge', async () => {
      suppliers.lines.threshold = THRESHOLD;
      await borderline();
      await pausedInFull(LIVE);

      const calibrations = calibrationsFor(
        memory,
        suppliers,
        REFUSING,
        undefined,
        judgesReading(() => ({
          status: 'set',
          judge: TeamJudge.of({
            harness: 'claude-code',
            profile: 'careful',
            model: 'claude-fable-5',
            effort: 'high',
          }),
          profile: A_JUDGE_PROFILE,
        })),
      );

      expect(await gateOf(calibrations)).toEqual({ kind: 'calibrating' });
      expect(await calibrations.grow(SET)).not.toBeNull();
    });

    it('does not grow a reading that misses its bar clearly, or tracks live', async () => {
      suppliers.lines.threshold = THRESHOLD;
      await ended('replay_live', [
        'original_0',
        'original_1',
        'original_2',
        'original_3',
        'original_4',
        'original_5',
      ]);

      const calibrations = calibrationsFor(memory, suppliers, REFUSING);

      expect((await calibrations.statusOf(SET))?.kind).toBe('off-live');
      expect(await calibrations.grow(SET)).toBeNull();
    });
  });

  // DOP-73: a search of a station whose live config has no reading of its own never reads as calibrated.
  describe('caveatAt', () => {
    const readingOf = (agentFingerprint: StationFingerprint | null) =>
      StationCalibration.measured({
        station: STATION,
        setId: SET.id,
        fingerprint: LIVE_FINGERPRINT,
        agentFingerprint,
        rubricVersion: null,
        replayId: ReplayId.of('replay_before'),
        figures: figuresOf({
          runs: 20,
          succeeded: 20,
          pairedTasks: 10,
          uncorrectedTasks: 10,
          discordantTasks: 0,
        }),
        at: NOW,
      });

    it('says a station whose judge alone changed since its last calibration was calibrated under the previous judge', async () => {
      await memory.calibrationRepository.add(readingOf(FINGERPRINT));

      expect(
        await calibrationsFor(memory, suppliers, REFUSING).caveatAt(SET.id),
      ).toEqual({ kind: 'replay-previous-judge', measuredAt: NOW });
    });

    it('says a station is not calibrated when its last reading was of another agent, or there is none', async () => {
      const calibrations = calibrationsFor(memory, suppliers, REFUSING);

      expect(await calibrations.caveatAt(SET.id)).toEqual({
        kind: 'replay-unread',
      });

      await memory.calibrationRepository.add(readingOf(null));

      expect(await calibrations.caveatAt(SET.id)).toEqual({
        kind: 'replay-unread',
      });
    });

    it('says nothing of a station whose live config tracks live', async () => {
      await ended('replay_live', ['original_0', 'original_1']);

      expect(
        await calibrationsFor(memory, suppliers, REFUSING).caveatAt(SET.id),
      ).toBeNull();
    });
  });

  // R11-P1-69: a pattern search may try a fix when replays of accepted work miss only the pattern's own claim, on runs people accepted before they began to send work back for it.
  describe("the pattern's own claim", () => {
    const CLAIM_SET = aSet(18);
    const CHANGELOG =
      "The run avoids what this station's work was sent back for: The agent left out the CHANGELOG line under Unreleased for a user-visible change.";
    const OLDER = Array.from({ length: 8 }, (_, at) => `original_${at}`);
    const missing = (claims: readonly string[]) =>
      JudgeVerdict.of({
        reference: true,
        claimResults: [true, !claims.includes(CHANGELOG)],
        claims: ['The change does what the spec describes.', CHANGELOG],
        passThreshold: 1,
        model: 'judge/model',
        reasons: [],
        guidance: null,
        mustHold: [CHANGELOG],
      });
    const aim = (claim: string | null) =>
      PatternAim.of({
        code: 'code',
        shows: 'The run leaves CHANGELOG.md out',
        gate: 'yes',
        tasks: OLDER.map((each) =>
          TaskId.of(each.replace('original_', 'task_')),
        ),
        runs: [],
        claim,
      });

    beforeEach(async () => {
      await memory.setRepository.add(CLAIM_SET);
      await memory.replayRepository.add(
        replayedAs(
          replayFor(
            CLAIM_SET,
            'replay_live',
            LIVE.id.value,
            null,
            true,
            2,
            null,
          ),
          (original) => (OLDER.includes(original) ? 'failed' : 'completed'),
          1,
          'USD',
          (original) => missing(OLDER.includes(original) ? [CHANGELOG] : []),
        ),
      );
      memory.stationThemes = [
        {
          id: 'pat_changelog',
          key: 'missing-changelog-entry',
          summary:
            'The agent left out the CHANGELOG line under Unreleased for a user-visible change.',
          surfaced: true,
          corrections: ['task_a', 'task_b'].map((taskId) => ({
            taskId,
            at: new Date(NOW.getTime() + 60 * 60_000),
          })),
        },
      ];
    });

    it("lets that pattern's search go with the caveat, and leaves a search with no pattern or no claim refused", async () => {
      const calibrations = calibrationsFor(memory, suppliers, REFUSING);
      const status = present(await calibrations.statusOf(CLAIM_SET));
      const caveat = {
        kind: 'replay-claim-on-pattern',
        claim: CHANGELOG,
        since: new Date(NOW.getTime() + 60 * 60_000),
        olderRuns: 8,
      };

      expect(status).toMatchObject({
        kind: 'off-live',
        shortfalls: ['success'],
      });
      expect(await calibrations.gateOf(CLAIM_SET, status)).toMatchObject({
        kind: 'refused',
        warning: { kind: 'replay-off-live' },
      });
      expect(
        await calibrations.gateOf(CLAIM_SET, status, aim(null)),
      ).toMatchObject({ kind: 'refused' });
      expect(
        await calibrations.gateOf(CLAIM_SET, status, aim(CHANGELOG)),
      ).toEqual({ kind: 'go', warning: caveat });
      expect(await calibrations.caveatAt(CLAIM_SET.id, aim(CHANGELOG))).toEqual(
        caveat,
      );
      expect(await calibrations.caveatAt(CLAIM_SET.id)).toEqual({
        kind: 'replay-unread',
      });
    });

    it('keeps it refused while people ask for no such claim', async () => {
      memory.stationThemes = [];

      const calibrations = calibrationsFor(memory, suppliers, REFUSING);
      const status = present(await calibrations.statusOf(CLAIM_SET));

      expect(
        await calibrations.gateOf(CLAIM_SET, status, aim(CHANGELOG)),
      ).toMatchObject({ kind: 'refused' });
    });
  });

  // DOP-72: a pattern search may try a fix when the A/A noise that refuses others sits on the pattern's own tasks.
  describe('noise on a pattern', () => {
    const NOISY = ['original_0', 'original_1', 'original_2', 'original_3'];

    const aimAt = (tasks: readonly string[]) =>
      PatternAim.of({
        code: 'code',
        shows: 'The run leaves the docs behind its change',
        gate: 'yes',
        tasks: tasks.map((each) => TaskId.of(each)),
        runs: [],
      });

    beforeEach(async () => {
      await memory.replayRepository.add(
        replayedAs(
          replayFor(SET, 'replay_live', LIVE.id.value, null, true, 2, null),
          (original, repeat) =>
            repeat === 2 && NOISY.includes(original) ? 'failed' : 'completed',
        ),
      );
    });

    it('refuses an unaimed search, and one whose pattern holds none of the noise, with the A/A reading', async () => {
      const calibrations = calibrationsFor(memory, suppliers, REFUSING);
      const status = present(await calibrations.statusOf(SET));

      expect(status).toMatchObject({
        kind: 'off-live',
        shortfalls: ['discordance'],
      });
      expect(await calibrations.gateOf(SET, status)).toMatchObject({
        kind: 'refused',
        warning: { kind: 'replay-off-live', shortfalls: ['discordance'] },
      });
      expect(
        await calibrations.gateOf(SET, status, aimAt(['task_8', 'task_9'])),
      ).toMatchObject({ kind: 'refused' });
    });

    it('lets a search for the pattern go, with the noise stated, when the noise sits on its tasks', async () => {
      const calibrations = calibrationsFor(memory, suppliers, REFUSING);
      const status = present(await calibrations.statusOf(SET));
      const aim = aimAt(['task_0', 'task_1', 'task_2', 'task_3']);
      const noise = {
        kind: 'replay-noise-on-pattern',
        inside: { count: 4, of: 4 },
        outside: { count: 0, of: 8 },
        maxDiscordance: 0.2,
      };

      expect(await calibrations.gateOf(SET, status, aim)).toEqual({
        kind: 'go',
        warning: noise,
      });
      expect(await calibrations.caveatAt(SET.id, aim)).toEqual(noise);
    });

    it('goes on with the search for the pattern when its seed reads that noise, and stops another', async () => {
      const calibrations = calibrationsFor(memory, suppliers, REFUSING);
      const seed = replayedAs(
        replayFor(SET, 'replay_seed', LIVE.id.value, null, true, 2, SEARCH_ID),
        (original, repeat) =>
          repeat === 2 && NOISY.includes(original) ? 'failed' : 'completed',
      );
      const { seed: seeded } = aSearch({ set: SET });

      await memory.replayRepository.add(seed);

      expect(
        await calibrations.seedUncalibrated(
          {
            seed: seeded,
            aim: aimAt(['task_0', 'task_1', 'task_2', 'task_3']),
          },
          [seed],
        ),
      ).toBeNull();
      expect(
        await calibrations.seedUncalibrated({ seed: seeded, aim: null }, [
          seed,
        ]),
      ).toMatchObject({
        kind: 'off-live',
        misses: [{ figure: 'discordance' }],
      });
    });
  });

  describe('start', () => {
    it('refuses without a replay_check on the line, whose ceiling it spends', async () => {
      expect(
        await calibrationsFor(memory, suppliers, REFUSING).start(SET, BY),
      ).toEqual({ outcome: 'no-replay-check' });
    });

    it('replays the whole set with the live config, each run twice, and answers the running one when asked again', async () => {
      suppliers.lines.threshold = ReplayThreshold.of({
        maxRegressions: 0,
        ceiling: 5,
        currency: 'USD',
        minGain: 0.05,
      });

      const calibrations = calibrationsFor(memory, suppliers, REFUSING);
      const started = await calibrations.start(SET, BY);

      expect(started.outcome).toBe('started');

      const replay = [...memory.replays.values()][0];

      expect(replay.repeats).toBe(2);
      expect(replay.runSubset).toBeNull();
      expect(replay.liveCandidate).toBe(true);
      expect(replay.searchId).toBeNull();
      expect(replay.ceiling.amount).toBe(5);
      // Judged and checked twice once it ends, as a search's calibration is (DOP-77).
      expect(replay.calibration).toBe(true);
      expect(replay.calibratesOutsideSearch).toBe(true);
      expect(await calibrations.start(SET, BY)).toEqual({
        outcome: 'measuring',
        replayId: replay.id,
      });
    });

    // r11-a Code Review (R11-P3-16): planned at about $0.08 a run, its runs cost $0.22.
    it('keeps the price its plan showed, and once it stopped for costing more, says what calibrating needs at what its runs cost', async () => {
      suppliers.lines.threshold = ReplayThreshold.of({
        maxRegressions: 0,
        ceiling: 11,
        currency: 'USD',
        minGain: 0.05,
      });
      memory.liveRunsOfConfig = {
        onConfig: 20,
        onOtherConfigs: 0,
        latestCosts: Array.from({ length: 20 }, () => Money.of(0.08, 'USD')),
        newestAt: null,
      };

      const calibrations = calibrationsFor(memory, suppliers, REFUSING);

      expect((await calibrations.start(SET, BY)).outcome).toBe('started');

      const started = present([...memory.replays.values()][0]);

      expect(started.plannedRate).toEqual(Money.of(0.08, 'USD'));

      const reserving = started.reserving(slots(10), runIds(), NOW);
      const ran = reserving.entries.reduce((built, entry) => {
        const run = entry.run;

        return run
          ? built
              .confirm(run, FINGERPRINT, NOW)
              .recordRunEnd(run, endOf('completed'))
              .measure(run, measuresOf(0.22, 60_000, 10), NOW)
          : built;
      }, reserving);

      await memory.replayRepository.save(ran.stop(NOW, BY, 'mispriced'));

      const retry = await calibrations.retryOf(SET, {
        kind: 'missing',
        measuring: null,
      });

      expect(retry?.stop).toEqual({
        kind: 'mispriced',
        measured: Money.of(0.22, 'USD'),
        planned: Money.of(0.08, 'USD'),
      });
      // The set's 12 tasks twice, at the $0.22 its own runs cost with room for dearer runs.
      expect(retry?.needed).toEqual(Money.ceiling(8, 'USD'));
      expect(retry?.retryCeiling).toEqual(Money.ceiling(11, 'USD'));
      expect(
        await calibrations.retryOf(SET, { kind: 'missing', measuring: ran.id }),
      ).toBeNull();
    });

    it('refuses a set with fewer tasks than a calibration pairs, which could only read too few', async () => {
      suppliers.lines.threshold = ReplayThreshold.of({
        maxRegressions: 0,
        ceiling: 5,
        currency: 'USD',
        minGain: 0.05,
      });

      const small = aSet(7);

      memory.sets.clear();
      await memory.setRepository.add(small);

      expect(
        await calibrationsFor(memory, suppliers, REFUSING).start(small, BY),
      ).toEqual({
        outcome: 'too-few-tasks',
        tasks: 7,
        uncorrected: 7,
        sentBack: 0,
        minTasks: 10,
        minSideTasks: 5,
      });
      expect(memory.replays.size).toBe(0);
    });

    it('refuses a set whose first runs people decided too rarely to read either side (DOP-56, DOP-61)', async () => {
      suppliers.lines.threshold = ReplayThreshold.of({
        maxRegressions: 0,
        ceiling: 5,
        currency: 'USD',
        minGain: 0.05,
      });
      for (const each of Array(8).keys()) {
        suppliers.insights.laterRuns.set(`original_${each}`, 2);
      }

      expect(
        await calibrationsFor(memory, suppliers, REFUSING).start(SET, BY),
      ).toEqual({
        outcome: 'too-few-tasks',
        tasks: 12,
        uncorrected: 4,
        sentBack: 0,
        minTasks: 10,
        minSideTasks: 5,
      });
      expect(memory.replays.size).toBe(0);
    });

    it('starts a calibration of a set whose first runs people mostly sent back (DOP-61)', async () => {
      suppliers.lines.threshold = ReplayThreshold.of({
        maxRegressions: 0,
        ceiling: 5,
        currency: 'USD',
        minGain: 0.05,
      });
      for (const each of Array(9).keys()) {
        suppliers.corrections.corrected.add(`original_${each}`);
      }

      expect(
        await calibrationsFor(memory, suppliers, REFUSING).start(SET, BY),
      ).toMatchObject({ outcome: 'started' });
    });

    it('replays the runs people sent back first when the set holds fewer of them, so a ceiling that stops it early cuts the accepted side (R10-22)', async () => {
      suppliers.lines.threshold = ReplayThreshold.of({
        maxRegressions: 0,
        ceiling: 5,
        currency: 'USD',
        minGain: 0.05,
      });
      // The newest first runs, last in the set's order.
      for (const each of [7, 9, 10, 11]) {
        suppliers.corrections.corrected.add(`original_${each}`);
      }

      const started = await calibrationsFor(memory, suppliers).start(SET, BY);
      const replay = [...memory.replays.values()][0];

      expect(started).toMatchObject({ outcome: 'started' });
      expect(replay.originals.map((each) => each.value).slice(0, 5)).toEqual([
        'original_7',
        'original_9',
        'original_10',
        'original_11',
        'original_0',
      ]);
    });

    it('replays the runs people accepted first when the set holds fewer of them than of those sent back (R10-22)', async () => {
      suppliers.lines.threshold = ReplayThreshold.of({
        maxRegressions: 0,
        ceiling: 5,
        currency: 'USD',
        minGain: 0.05,
      });
      for (const each of Array(7).keys()) {
        suppliers.corrections.corrected.add(`original_${each}`);
      }

      const started = await calibrationsFor(memory, suppliers).start(SET, BY);
      const replay = [...memory.replays.values()][0];

      expect(started).toMatchObject({ outcome: 'started' });
      expect(replay.originals.map((each) => each.value).slice(0, 5)).toEqual([
        'original_7',
        'original_8',
        'original_9',
        'original_10',
        'original_11',
      ]);
    });

    it('refuses a replay_check ceiling that cannot replay every task twice at what the live config last cost a run', async () => {
      suppliers.lines.threshold = ReplayThreshold.of({
        maxRegressions: 0,
        ceiling: 5,
        currency: 'USD',
        minGain: 0.05,
      });
      await memory.replayRepository.add(
        replayedAs(
          replayFor(SET, 'replay_pricey', LIVE.id.value, null, true, 2),
          () => 'completed',
          2.08,
        ),
      );

      expect(
        await calibrationsFor(memory, suppliers, REFUSING).start(SET, BY),
      ).toEqual({
        outcome: 'ceiling-too-low',
        perRun: Money.of(2.08, 'USD'),
        pricedFrom: 'replay',
        // The set's 12 tasks twice, each at the mean with room for dearer runs, dearer than the dearest run but the top tenth.
        needed: Money.of(74.88, 'USD'),
        judging: null,
        ceiling: Money.ceiling(5, 'USD'),
        tasks: 12,
        raise: CeilingRaise.of({
          ceiling: 'replay_check',
          onStation: false,
          written: Money.ceiling(5, 'USD'),
          needed: Money.of(74.88, 'USD'),
        }),
      });
      expect(memory.replays.size).toBe(1);

      const planning = await calibrationsFor(
        memory,
        suppliers,
        REFUSING,
      ).planOf(SET);

      expect(planning?.plan.needed).toEqual(Money.of(74.88, 'USD'));
      expect(planning?.raise?.to).toEqual(Money.ceiling(75, 'USD'));
    });

    it('sizes the calibration’s ceiling from what it needs when the line leaves the replay_check ceiling out (R11 F1)', async () => {
      suppliers.lines.threshold = ReplayThreshold.of({
        maxRegressions: 0,
        ceiling: 10,
        currency: 'USD',
        minGain: 0.05,
        ceilingSized: true,
      });
      await memory.replayRepository.add(
        replayedAs(
          replayFor(SET, 'replay_pricey', LIVE.id.value, null, true, 2),
          () => 'completed',
          2.08,
        ),
      );

      const started = await calibrationsFor(memory, suppliers, REFUSING).start(
        SET,
        BY,
      );
      const replay =
        started.outcome === 'started'
          ? await memory.replayRepository.find(started.replayId)
          : null;

      // The 74.88 USD it needs, as a whole amount.
      expect(replay?.ceiling).toEqual(Money.ceiling(75, 'USD'));
    });

    // r11-b Implementation’s 3d050660: sized for 10 of its 30 tasks, it stopped at its 9 USD ceiling reading nothing.
    it('sizes the calibration’s ceiling for every task it replays and judging them all, keeping that judging for judging (R11-P1-83)', async () => {
      suppliers.lines.threshold = ReplayThreshold.of({
        maxRegressions: 0,
        ceiling: 10,
        currency: 'USD',
        minGain: 0.05,
        ceilingSized: true,
      });
      memory.liveRunsOfConfig = {
        onConfig: 20,
        onOtherConfigs: 0,
        latestCosts: Array.from({ length: 20 }, () => Money.of(0.1, 'USD')),
        newestAt: null,
      };

      const started = await calibrationsFor(memory, suppliers, REFUSING).start(
        SET,
        BY,
      );
      const replay =
        started.outcome === 'started'
          ? await memory.replayRepository.find(started.replayId)
          : null;

      // The set’s 12 tasks twice: 24 runs at 0.10 USD with room for dearer runs.
      expect(replay?.ceiling).toEqual(Money.ceiling(4, 'USD'));
      expect(replay?.runsPart.amount).toBeGreaterThanOrEqual(3.6);
    });

    it('refuses a sized calibration whose judging is more than what is left of the line’s search month, naming the amount and the setting (R11-P1-83)', async () => {
      suppliers.lines.threshold = ReplayThreshold.of({
        maxRegressions: 0,
        ceiling: 10,
        currency: 'USD',
        minGain: 0.05,
        ceilingSized: true,
      });
      const monthOf = (monthlyCeiling: number) =>
        SearchPolicy.of({
          enabled: true,
          monthlyCeiling,
          currency: 'USD',
          ceiling: 10,
          ceilingOnStation: false,
          periodMilliseconds: 1,
          onAlert: true,
          cooldownMilliseconds: 1,
          agent: null,
          iterations: null,
          repeats: null,
          objective: null,
          requestsPerDay: 3,
        });
      const replay = replayedAs(
        replayFor(SET, 'replay_pricey', LIVE.id.value, null, true, 2),
        () => 'completed',
        0.32,
      );

      await memory.replayRepository.add(replay);
      for (const entry of replay.entries) {
        await memory.judgeSpendRepository.record({
          workspaceId: WorkspaceId.of('workspace_1'),
          purpose: 'replays.change-judge',
          key: `change-judging:${present(entry.run).value}:1:1`,
          searchId: SEARCH_ID,
          spent: Money.of(0.25, 'USD'),
          at: NOW,
        });
      }
      suppliers.lines.search = monthOf(10);

      const calibrations = calibrationsFor(memory, suppliers, REFUSING);
      const refused = await calibrations.start(SET, BY);

      // 12 tasks twice, each run judged twice and each original's own work once, at 0.25 USD a session.
      expect(refused).toEqual({
        outcome: 'over-month',
        needed: Money.of(15, 'USD'),
        left: Money.of(10, 'USD'),
        awaitsVerdicts: false,
      });
      expect(memory.replays.size).toBe(1);
      expect(
        refused.outcome === 'over-month'
          ? calibrationStartRefusal(refused)
          : null,
      ).toBe(
        'Judging a calibration needs about 15.00 USD, more than the 10.00 USD left of the line’s monthly_ceiling this month; raise monthly_ceiling or wait for the next month.',
      );
      expect((await calibrations.planOf(SET))?.refusal?.outcome).toBe(
        'over-month',
      );

      // A month that holds it but for what second judgings hold: their verdicts bring the room back.
      suppliers.lines.search = monthOf(15);
      memory.judgings = {
        secondJudgingsOut: async () =>
          Array.from({ length: 99 }, (_, at) => ({
            runId: RunId.of(`judged_${at}`),
            searchId: null,
          })),
      };

      const awaiting = await calibrations.start(SET, BY);

      expect(
        awaiting.outcome === 'over-month'
          ? calibrationStartRefusal(awaiting)
          : awaiting,
      ).toBe(
        'Judging a calibration needs about 15.00 USD, more than the 0.15 USD left of the line’s search month while it keeps room for judging replays a second time. The part of that room that judging does not use comes back once the verdicts are in, within 2 days. Please start the calibration again then.',
      );
      memory.judgings = { secondJudgingsOut: async () => [] };

      // The month counts a calibration's judging, not its runs: a month that holds the 15 USD judging starts its 27 USD ceiling.
      suppliers.lines.search = monthOf(20);

      const whole = present(
        await (async () => {
          const started = await calibrations.start(SET, BY);

          return started.outcome === 'started'
            ? memory.replayRepository.find(started.replayId)
            : null;
        })(),
      );

      expect(whole.ceiling).toEqual(Money.ceiling(27, 'USD'));

      // Once judging it took 10 USD of the month, a start holds the share of the set whose judging the 10 USD left pays for, and pauses there for the month to renew.
      await memory.replaySpendRepository.record({
        workspaceId: WorkspaceId.of('workspace_1'),
        purpose: 'replays.change-judge',
        key: 'judged_month',
        replayId: whole.id,
        lineId: whole.station.lineId,
        stationId: whole.station.stationId,
        spent: Money.of(10, 'USD'),
        at: NOW,
      });
      await memory.replayRepository.save(whole.stop(NOW, BY, 'requested'));

      const started = await calibrations.start(SET, BY);
      const part = present(
        started.outcome === 'started'
          ? await memory.replayRepository.find(started.replayId)
          : null,
      );

      expect(part.judgingPart.isWithin(Money.of(10, 'USD'))).toBe(true);
      expect(part.ceiling.isWithin(Money.ceiling(26, 'USD'))).toBe(true);
    });

    // r11-d's written 90 USD ceiling read a station for 58.70 USD, but its whole plan at the dearest prices needs about 105 USD.
    it('starts under a written ceiling that holds what a calibration costs on average, though not its whole plan, and refuses one that holds less', async () => {
      const writtenAt = (ceiling: number) =>
        ReplayThreshold.of({
          maxRegressions: 0,
          ceiling,
          currency: 'USD',
          minGain: 0.05,
        });
      // Runs of 0.10 USD on average, a tenth of them 0.40 USD: the plan prices each at 0.40 USD.
      memory.liveRunsOfConfig = {
        onConfig: 20,
        onOtherConfigs: 0,
        latestCosts: Array.from({ length: 20 }, (_, at) =>
          Money.of(at < 3 ? 0.4 : 0.1, 'USD'),
        ),
        newestAt: null,
      };

      const calibrations = calibrationsFor(memory, suppliers, REFUSING);

      // 24 runs: about 3.40 USD on average, 9.60 USD as planned.
      suppliers.lines.threshold = writtenAt(2);
      expect((await calibrations.start(SET, BY)).outcome).toBe(
        'ceiling-too-low',
      );

      suppliers.lines.threshold = writtenAt(5);
      expect((await calibrations.planOf(SET))?.refusal).toBeNull();
      expect((await calibrations.start(SET, BY)).outcome).toBe('started');
    });

    // Lab / Pricey: the plan said about 6.71 USD; judging the calibration's runs cost 5.29 USD more.
    it('prices judging the calibration from the sessions that judged the newest replay of the live config (R10-13)', async () => {
      suppliers.lines.threshold = ReplayThreshold.of({
        maxRegressions: 0,
        ceiling: 5,
        currency: 'USD',
        minGain: 0.05,
      });
      const replay = replayedAs(
        replayFor(SET, 'replay_pricey', LIVE.id.value, null, true, 2),
        () => 'completed',
        0.32,
      );
      const spend = (key: string, amount: number) =>
        memory.judgeSpendRepository.record({
          workspaceId: WorkspaceId.of('workspace_1'),
          purpose: 'replays.change-judge',
          key,
          searchId: SEARCH_ID,
          spent: Money.of(amount, 'USD'),
          at: NOW,
        });

      await memory.replayRepository.add(replay);
      for (const [place, entry] of replay.entries.entries()) {
        await spend(
          `change-judging:${present(entry.run).value}:1:1`,
          place % 2 === 0 ? 0.2 : 0.3,
        );
      }
      // A candidate's judging and a pair judging of the same search price nothing here.
      await spend('change-judging:run_of_a_candidate:1:1', 4);
      await spend('side-by-side-judging:run_x:run_y:1:run-first', 4);

      expect(
        await calibrationsFor(memory, suppliers, REFUSING).start(SET, BY),
      ).toMatchObject({
        outcome: 'ceiling-too-low',
        // 11.52 USD of runs and their judging, which the ceiling pays for too (R10-21).
        needed: Money.of(29.52, 'USD'),
        // 12 tasks twice, each run judged twice, and each original's own work once (R11-P3-18), at 0.30 USD a session, the dearest but the top tenth (R11-P1-83).
        judging: Money.of(18, 'USD'),
      });
    });

    it('plans runs and their judging within the replay_check ceiling, keeping judging’s part from the runs (R10-21)', async () => {
      suppliers.lines.threshold = ReplayThreshold.of({
        maxRegressions: 0,
        ceiling: 15,
        currency: 'USD',
        minGain: 0.05,
      });
      const replay = replayedAs(
        replayFor(SET, 'replay_pricey', LIVE.id.value, null, true, 2),
        () => 'completed',
        0.32,
      );

      await memory.replayRepository.add(replay);
      for (const entry of replay.entries) {
        await memory.judgeSpendRepository.record({
          workspaceId: WorkspaceId.of('workspace_1'),
          purpose: 'replays.change-judge',
          key: `change-judging:${present(entry.run).value}:1:1`,
          searchId: SEARCH_ID,
          spent: Money.of(0.25, 'USD'),
          at: NOW,
        });
      }

      const plan = (
        await calibrationsFor(memory, suppliers, REFUSING).planOf(SET)
      )?.plan;
      const expected = present(plan?.expected ?? null).amount;
      const judging = present(plan?.judging ?? null).amount;

      // 24 runs at 0.32 USD and 15 USD judging them twice and each original's own work once would pass 15 USD: judging keeps 9.92 USD, runs get the 5.08 USD left.
      expect(expected).toBeCloseTo(5.08);
      expect(judging).toBeCloseTo(9.92);
      expect(expected + judging).toBeLessThanOrEqual(15 + 1e-9);
    });

    // tp-d Implementation: effort max replaced a config that ran 30 times live at about $0.14 a run.
    it('waits for runs of a live config that replaced another, instead of pricing it from the other’s (DOP-43)', async () => {
      suppliers.lines.threshold = ReplayThreshold.of({
        maxRegressions: 0,
        ceiling: 5,
        currency: 'USD',
        minGain: 0.05,
      });
      memory.liveRunsOfConfig = {
        onConfig: 1,
        onOtherConfigs: 30,
        latestCosts: [Money.of(2.08, 'USD')],
        newestAt: null,
      };

      expect(
        await calibrationsFor(memory, suppliers, REFUSING).start(SET, BY),
      ).toEqual({ outcome: 'awaiting-live-runs', runs: 1, needed: 3 });
      expect(memory.replays.size).toBe(0);

      memory.liveRunsOfConfig = {
        onConfig: 3,
        onOtherConfigs: 30,
        latestCosts: [2.2, 2.0, 2.04].map((each) => Money.of(each, 'USD')),
        newestAt: null,
      };

      const refused = await calibrationsFor(memory, suppliers, REFUSING).start(
        SET,
        BY,
      );

      expect(refused).toMatchObject({
        outcome: 'ceiling-too-low',
        pricedFrom: 'live-runs',
      });
      expect(
        refused.outcome === 'ceiling-too-low' ? refused.needed.amount : null,
      ).toBeCloseTo(74.88);
    });

    it('reads the live runs of the config’s agent, so a judge-only change waits for no runs (DOP-69)', async () => {
      const agent = StationFingerprint.of('c'.repeat(64));
      const live = await suppliers.candidates.live();

      suppliers.candidates.live = async () =>
        live && { ...live, agentFingerprint: agent };
      suppliers.lines.threshold = ReplayThreshold.of({
        maxRegressions: 0,
        ceiling: 8,
        currency: 'USD',
        minGain: 0.05,
      });
      memory.liveRunsOfConfig = {
        onConfig: 12,
        onOtherConfigs: 0,
        latestCosts: [Money.of(0.2, 'USD')],
        newestAt: null,
      };

      expect(
        (await calibrationsFor(memory, suppliers, REFUSING).start(SET, BY))
          .outcome,
      ).toBe('started');
      expect(memory.liveRunsAskedOf).toEqual(agent);
    });

    it('prices from a replay of the live config once there is one, whatever its live runs', async () => {
      suppliers.lines.threshold = ReplayThreshold.of({
        maxRegressions: 0,
        ceiling: 8,
        currency: 'USD',
        minGain: 0.05,
      });
      memory.liveRunsOfConfig = {
        onConfig: 0,
        onOtherConfigs: 30,
        latestCosts: [],
        newestAt: null,
      };
      await memory.replayRepository.add(
        replayedAs(
          replayFor(SET, 'replay_cheap', LIVE.id.value, null, true, 2),
          () => 'completed',
          0.2,
        ),
      );

      expect(
        (await calibrationsFor(memory, suppliers, REFUSING).start(SET, BY))
          .outcome,
      ).toBe('started');
    });

    it('starts when the live config last cost little enough a run', async () => {
      suppliers.lines.threshold = ReplayThreshold.of({
        maxRegressions: 0,
        ceiling: 8,
        currency: 'USD',
        minGain: 0.05,
      });
      await memory.replayRepository.add(
        replayedAs(
          replayFor(SET, 'replay_cheap', LIVE.id.value, null, true, 2),
          () => 'completed',
          0.2,
        ),
      );

      expect(
        (await calibrationsFor(memory, suppliers, REFUSING).start(SET, BY))
          .outcome,
      ).toBe('started');
    });

    it('refuses while a search of the station runs, which measures it itself, and its plan says so (R10-7)', async () => {
      suppliers.lines.threshold = ReplayThreshold.of({
        maxRegressions: 0,
        ceiling: 5,
        currency: 'USD',
        minGain: 0.05,
      });
      await memory.searchRepository.add(aSearch({ set: SET }));
      const calibrations = calibrationsFor(memory, suppliers, REFUSING);

      expect((await calibrations.planOf(SET))?.refusal).toEqual({
        outcome: 'searching',
      });
      expect(await calibrations.start(SET, BY)).toEqual({
        outcome: 'searching',
      });
    });

    it('refuses the plan first while the team has no judge, so the calibration judges nothing', async () => {
      suppliers.lines.threshold = ReplayThreshold.of({
        maxRegressions: 0,
        ceiling: 5,
        currency: 'USD',
        minGain: 0.05,
      });
      await memory.searchRepository.add(aSearch({ set: SET }));
      const calibrations = calibrationsFor(
        memory,
        suppliers,
        REFUSING,
        undefined,
        judgesReading(() => ({ status: 'unset' })),
      );

      expect((await calibrations.planOf(SET))?.refusal).toEqual({
        outcome: 'judging-held',
        reason: "Set the team's judge in Terraform.",
      });
      await expect(calibrations.start(SET, BY)).rejects.toThrow(
        "Set the team's judge in Terraform.",
      );
      expect(await memory.replayRepository.ofSet(SET.id)).toEqual([]);
    });

    it('plans no calibration of a set without runs, as its start refuses it (R10-7)', async () => {
      suppliers.lines.threshold = ReplayThreshold.of({
        maxRegressions: 0,
        ceiling: 5,
        currency: 'USD',
        minGain: 0.05,
      });
      const empty = aSet(0);
      await memory.setRepository.add(empty);
      const calibrations = calibrationsFor(memory, suppliers, REFUSING);

      expect((await calibrations.planOf(empty))?.refusal).toEqual({
        outcome: 'no-runs-to-replay',
      });
      expect(await calibrations.start(empty, BY)).toEqual({
        outcome: 'no-runs-to-replay',
      });
    });

    it('refreshes the set first, so a station whose accepted runs changed no file is refused without runs people sent back (R10)', async () => {
      suppliers.lines.threshold = ReplayThreshold.of({
        maxRegressions: 0,
        ceiling: 5,
        currency: 'USD',
        minGain: 0.05,
      });
      const judged = new FakeJudgedRuns();
      for (const run of SET.runs) {
        suppliers.insights.acceptedLater.set(
          run.value,
          `accepted_${run.value}`,
        );
        judged.unchanged.add(`accepted_${run.value}`);
        judged.handovers.set(`accepted_${run.value}`, {
          note: 'Clear to plan: yes.',
          to: { kind: 'station', name: 'Spec' },
        });
      }
      const refreshing = refreshingFor(
        memory,
        suppliers,
        suppliers.insights,
        undefined,
        judged,
      );

      expect(
        await calibrationsFor(memory, suppliers, REFUSING, refreshing).start(
          SET,
          BY,
        ),
      ).toEqual({
        outcome: 'too-few-sent-back',
        sentBack: 0,
        minSideTasks: 5,
      });
      expect(memory.replays.size).toBe(0);
    });
  });
});

describe('a seed its search’s end cut short', () => {
  const partlyRun = (stoppedBecause: 'search-ended' | 'requested') => {
    const reserved = replayFor(
      SET,
      'replay_seed',
      LIVE.id.value,
      null,
      true,
      2,
      SEARCH_ID,
    ).reserving(slots(10), runIds(), NOW);
    const run = reserved.entries.reduce(
      (built, entry) =>
        entry.run
          ? built
              .confirm(entry.run, FINGERPRINT, NOW)
              .recordRunEnd(entry.run, endOf('completed'))
              .recordReview(entry.run, PASSED, null, later(60_000))
              .measure(
                entry.run,
                measuresOf(1, 60_000, 10, 'USD'),
                later(61_000),
              )
              .recordVerdict(entry.run, REFERENCE_MET, later(62_000))
          : built,
      reserved,
    );

    return run.stop(later(120_000), BY, stoppedBecause);
  };

  it.each([
    ['search-ended', 0],
    ['requested', 1],
  ] as const)(
    'keeps a reading of a seed stopped as %s only when a person stopped it',
    async (stoppedBecause, readings) => {
      const seed = partlyRun(stoppedBecause);
      const calibrations = calibrationsFor(memory, suppliers, REFUSING);

      await memory.replayRepository.add(seed);
      await calibrations.replayEnded(
        new ReplayEnded(seed.id, STATION.workspaceId, SEARCH_ID, 'stopped'),
      );

      expect(memory.calibrations.size).toBe(readings);
    },
  );

  it('reads the station again when a reading kept from before was such a seed’s', async () => {
    const seed = partlyRun('search-ended');

    await memory.replayRepository.add(seed);
    await memory.calibrationRepository.add(
      StationCalibration.measured({
        station: STATION,
        setId: SET.id,
        fingerprint: LIVE_FINGERPRINT,
        agentFingerprint: null,
        rubricVersion: null,
        replayId: seed.id,
        figures: figuresOf({
          runs: 10,
          succeeded: 10,
          pairedTasks: 5,
          uncorrectedTasks: 5,
          discordantTasks: 0,
        }),
        at: NOW,
      }),
    );

    const status = await calibrationsFor(memory, suppliers, REFUSING).statusOf(
      SET,
    );

    expect(
      status && 'calibration' in status ? status.calibration : null,
    ).toBeNull();
  });

  it('reads a reading kept before such a seed’s as the newest one (R11-F18)', async () => {
    const seed = partlyRun('search-ended');
    const kept = (
      fingerprint: StationFingerprint,
      replayId: ReplayId,
      at: Date,
    ) =>
      StationCalibration.measured({
        station: STATION,
        setId: SET.id,
        fingerprint,
        agentFingerprint: null,
        rubricVersion: null,
        replayId,
        figures: figuresOf({
          runs: 20,
          succeeded: 20,
          pairedTasks: 10,
          uncorrectedTasks: 10,
          discordantTasks: 0,
        }),
        at,
      });

    await memory.replayRepository.add(seed);
    await memory.calibrationRepository.add(
      kept(
        StationFingerprint.of('c'.repeat(64)),
        ReplayId.of('replay_before'),
        NOW,
      ),
    );
    await memory.calibrationRepository.add(
      kept(LIVE_FINGERPRINT, seed.id, later(120_000)),
    );

    expect(
      await calibrationsFor(memory, suppliers, REFUSING).statusOf(SET),
    ).toMatchObject({
      kind: 'stale',
      calibration: { replayId: ReplayId.of('replay_before') },
    });
  });
});

describe('configStatusOf', () => {
  it('reads an ended calibration under the config it replayed, once the station’s config changed since', async () => {
    const calibrations = calibrationsFor(memory, suppliers, REFUSING);
    const replay = await ended('replay_live', []);

    await calibrations.replayEnded(endedOf('replay_live'));

    const live = present(await suppliers.candidates.live());

    suppliers.candidates.live = async () => ({
      ...live,
      fingerprint: StationFingerprint.of('f'.repeat(64)),
    });

    expect((await calibrations.statusOf(SET))?.kind).toBe('stale');
    expect(await calibrations.configStatusOf(replay)).toMatchObject({
      kind: 'tracks-live',
      calibration: { replayId: replay.id },
    });
  });

  it('reads too few tasks for a calibration stopped short, though another config was read since', async () => {
    const calibrations = calibrationsFor(memory, suppliers, REFUSING);
    const other = candidateOf(
      'live',
      'candidate_other',
      null,
      null,
      StationFingerprint.of('f'.repeat(64)),
    );
    const stopped = replayFor(
      SET,
      'replay_stopped',
      other.id.value,
      null,
      true,
      2,
      null,
    ).stop(NOW, BY, 'stale');

    await memory.candidateRepository.add(other);
    await memory.replayRepository.add(stopped);
    await ended('replay_live', [], SEARCH_ID);
    await calibrations.replayEnded(endedOf('replay_live', SEARCH_ID));

    expect((await calibrations.statusOf(SET))?.kind).toBe('tracks-live');
    expect((await calibrations.configStatusOf(stopped))?.kind).toBe('too-few');
  });
});

describe('a calibration paused at its ceiling', () => {
  const written = (ceiling: number) =>
    ReplayThreshold.of({
      maxRegressions: 0,
      ceiling,
      currency: 'USD',
      minGain: 0.05,
    });

  const judgeReadingOf = (model: string): JudgeReading => ({
    status: 'set',
    judge: TeamJudge.of({
      harness: 'claude-code',
      profile: 'careful',
      model,
      effort: 'high',
    }),
    profile: A_JUDGE_PROFILE,
  });

  // Started under a 5 USD ceiling at 0.10 USD a run, its runs cost 0.50 USD: it pauses once they spent the ceiling.
  const pausedOne = async (calibrations: ReplayCalibrations) => {
    suppliers.lines.threshold = written(5);
    memory.liveRunsOfConfig = {
      onConfig: 20,
      onOtherConfigs: 0,
      latestCosts: Array.from({ length: 20 }, () => Money.of(0.1, 'USD')),
      newestAt: null,
    };

    const started = await calibrations.start(SET, BY);
    let replay = present(
      started.outcome === 'started'
        ? await memory.replayRepository.find(started.replayId)
        : null,
    );
    const ids = runIds();

    while (replay.isDispatching) {
      const reserving = replay.reserving(slots(1), ids, NOW);
      const run = present(reserving.runsInFlight[0]);

      replay = reserving
        .confirm(run, FINGERPRINT, NOW)
        .recordRunEnd(run, endOf('completed'))
        .recordReview(run, PASSED, null, later(60_000))
        .measure(run, measuresOf(0.5, 60_000, 10), later(61_000))
        .recordVerdict(run, REFERENCE_MET, later(62_000));
    }

    await memory.replayRepository.save(replay);

    return replay;
  };

  it('pauses with the runs it read, and a start says what it needs rather than starting another', async () => {
    const calibrations = calibrationsFor(memory, suppliers, REFUSING);
    const paused = await pausedOne(calibrations);

    expect(paused.current).toBe('paused');
    expect(paused.judgedRuns).toBe(10);

    const refused = await calibrations.start(SET, BY);

    expect(refused).toMatchObject({
      outcome: 'paused',
      pause: { kind: 'ceiling', ceiling: Money.ceiling(5, 'USD') },
    });
    expect(memory.replays.size).toBe(1);
    expect((await calibrations.pauseOf(SET))?.replayId).toEqual(paused.id);
    expect((await calibrations.planOf(SET))?.resumes).toMatchObject({
      replayId: paused.id,
      runs: 14,
    });
  });

  it('resumes the paused one once its ceiling is raised, under that ceiling, keeping what it read', async () => {
    const calibrations = calibrationsFor(memory, suppliers, REFUSING);
    const paused = await pausedOne(calibrations);

    suppliers.lines.threshold = written(50);

    expect(await calibrations.start(SET, BY)).toEqual({
      outcome: 'resumed',
      replayId: paused.id,
    });

    const resumed = present(await memory.replayRepository.find(paused.id));

    expect(resumed.current).toBe('queued');
    expect(resumed.ceiling).toEqual(Money.ceiling(50, 'USD'));
    expect(resumed.judgedRuns).toBe(10);
    expect(memory.replays.size).toBe(1);
  });

  it('ends it judge-changed, and starts afresh, once the team’s judge changed while it was paused', async () => {
    const paused = await pausedOne(
      calibrationsFor(memory, suppliers, REFUSING),
    );

    suppliers.lines.threshold = written(50);

    const another = calibrationsFor(
      memory,
      suppliers,
      REFUSING,
      undefined,
      judgesReading(() => ({
        status: 'set',
        judge: TeamJudge.of({
          harness: 'claude-code',
          profile: 'careful',
          model: 'claude-fable-5',
          effort: 'high',
        }),
        profile: A_JUDGE_PROFILE,
      })),
    );

    expect((await another.start(SET, BY)).outcome).toBe('started');
    expect(
      present(await memory.replayRepository.find(paused.id)).stoppedBecause,
    ).toBe('judge-changed');
    expect(memory.replays.size).toBe(2);
  });

  it('waits while the team has no judge, and names the judge once another is set, though the rubric version covers the judge', async () => {
    const live = present(await suppliers.candidates.live());
    let reading = judgeReadingOf('claude-opus-5-5');
    let rubric = 'a';
    const calibrations = calibrationsFor(
      memory,
      suppliers,
      REFUSING,
      undefined,
      judgesReading(() => reading),
    );

    // As station-identity.ts versions a rubric: by its claims and the judge of the team.
    suppliers.candidates.live = async () => ({
      ...live,
      scoring: CandidateScoring.of({
        checksChanges: false,
        judge: JudgeCriteria.of({ claims: ['It works.'] }),
        rubricVersion: RubricVersion.of(rubric.repeat(64)),
      }),
    });

    const paused = await pausedOne(calibrations);

    reading = { status: 'unset' };
    rubric = 'b';
    expect((await calibrations.takeUp(paused, SET, BY)).kind).toBe('waits');
    expect(present(await memory.replayRepository.find(paused.id)).current).toBe(
      'paused',
    );

    reading = judgeReadingOf('claude-fable-5');
    rubric = 'c';
    expect((await calibrations.takeUp(paused, SET, BY)).kind).toBe(
      'judge-changed',
    );
  });

  it('ends it stale, and starts afresh, once the station’s config changed while it was paused', async () => {
    const calibrations = calibrationsFor(memory, suppliers, REFUSING);
    const paused = await pausedOne(calibrations);

    suppliers.lines.threshold = written(50);
    const live = await suppliers.candidates.live();

    suppliers.candidates.live = async () =>
      live && { ...live, fingerprint: StationFingerprint.of('f'.repeat(64)) };

    const started = await calibrations.start(SET, BY);

    expect(
      present(await memory.replayRepository.find(paused.id)).stoppedBecause,
    ).toBe('stale');
    expect(started.outcome).not.toBe('resumed');
  });
});
