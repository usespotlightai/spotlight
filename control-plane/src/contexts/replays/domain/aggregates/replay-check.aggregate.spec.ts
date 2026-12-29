import {
  type CheckStopping,
  ReplayCheck,
} from '@replays/domain/aggregates/replay-check.aggregate';
import { ReplayCheckStarted } from '@replays/domain/events/replay-check-started.event';
import { ReplayCheckStopRequested } from '@replays/domain/events/replay-check-stop-requested.event';
import { InvalidMoneyError } from '@replays/domain/exceptions/invalid-money.error';
import { InvalidReplayCheckError } from '@replays/domain/exceptions/invalid-replay-check.error';
import { ReplayCheckUnstoppableError } from '@replays/domain/exceptions/replay-check-unstoppable.error';
import {
  aSet,
  BY,
  ENTRIES,
  FINGERPRINT,
  HASHES,
  LIVE_FINGERPRINT,
  LIVE_HASHES,
  NOW,
  OTHER_ENTRIES,
  replayedAs,
  replayFor,
  STATION,
} from '@replays/domain/replays.fake-spec';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CheckedChange } from '@replays/domain/value-objects/checked-change.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { PlannedRef } from '@replays/domain/value-objects/planned-ref.vo';
import { ReplayCheckId } from '@replays/domain/value-objects/replay-check-id.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import { ReusedReplays } from '@replays/domain/value-objects/reused-replays.vo';
import { StationHashes } from '@replays/domain/value-objects/station-hashes.vo';
import { instanceOf } from '@shared-kernel/domain/instance-of.fake-spec';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { describe, expect, it } from 'vitest';

const started = (more: Partial<Parameters<typeof ReplayCheck.start>[0]> = {}) =>
  ReplayCheck.start({
    id: ReplayCheckId.of('check_1'),
    station: STATION,
    stationKey: 'build',
    setId: ReplaySetId.of('set_1'),
    candidateId: CandidateId.of('candidate_planned'),
    replayId: ReplayId.of('replay_1'),
    setRuns: aSet(2).runs,
    reused: null,
    setEntries: ENTRIES,
    attempt: 1,
    ref: PlannedRef.of({ pullRequest: 42 }),
    liveFingerprint: LIVE_FINGERPRINT,
    candidateFingerprint: FINGERPRINT,
    liveHashes: LIVE_HASHES,
    candidateHashes: HASHES,
    threshold: ReplayThreshold.of({
      maxRegressions: 0,
      ceiling: 10,
      currency: 'USD',
      minGain: 0.05,
    }),
    repeats: 1,
    scoringPinnedToLive: ['diffs', 'check'],
    createdAt: NOW,
    by: BY,
    ...more,
  });

const SET = aSet(2);

const OWN = PlannedRef.of({ pullRequest: 42 });

describe('ReplayCheck', () => {
  it('records that it started, named by the change it checks, recording what it pinned to live in order', () => {
    const check = started();
    const [event] = check.pullEvents();

    expect(event).toBeInstanceOf(ReplayCheckStarted);
    expect(instanceOf(ReplayCheckStarted, event).change).toMatchObject({
      resource: 'replay-check',
      action: 'created',
      key: 'PR #42',
    });
    expect(check.scoringPinnedToLive).toEqual(['check', 'diffs']);
  });

  it('starts at version 0 and keeps its start event through a baseline change', () => {
    const check = started().recordBaseline();

    expect(check.version).toBe(0);
    expect(check.baseline).toBe('found');
    expect(check.pullEvents()).toEqual([expect.any(ReplayCheckStarted)]);
  });

  it('checks a change to how the station runs, counting its attempts from 1', () => {
    expect(() => started({ candidateHashes: LIVE_HASHES })).toThrow(
      InvalidReplayCheckError,
    );
    expect(() => started({ attempt: 0 })).toThrow(InvalidReplayCheckError);
  });

  it('is reused only for its own set with the same runs, under the same threshold, while running, passed or failed', () => {
    const check = started({ setId: SET.id, setEntries: ENTRIES });
    const threshold = ReplayThreshold.of({
      maxRegressions: 0,
      ceiling: 10,
      currency: 'USD',
      minGain: 0.05,
    });
    const raised = ReplayThreshold.of({
      maxRegressions: 1,
      ceiling: 10,
      currency: 'USD',
      minGain: 0.05,
    });
    const reusable = (result: 'running' | 'passed' | 'failed' | 'undecided') =>
      check.reusableFor(
        check.change,
        SET.id,
        ENTRIES,
        threshold,
        1,
        result,
        OWN,
        null,
      );

    expect(reusable('running')).toBe(true);
    expect(reusable('passed')).toBe(true);
    expect(reusable('failed')).toBe(true);
    expect(reusable('undecided')).toBe(false);
    expect(
      check.reusableFor(
        check.change,
        SET.id,
        ENTRIES,
        raised,
        1,
        'passed',
        OWN,
        null,
      ),
    ).toBe(false);
    expect(
      check.reusableFor(
        CheckedChange.of(LIVE_HASHES, LIVE_HASHES),
        SET.id,
        ENTRIES,
        threshold,
        1,
        'passed',
        OWN,
        null,
      ),
    ).toBe(false);
    expect(ReplayCheck.nextAttemptAfter([check], check.change)).toBe(
      check.attempt + 1,
    );
    expect(
      ReplayCheck.nextAttemptAfter(
        [check],
        CheckedChange.of(LIVE_HASHES, LIVE_HASHES),
      ),
    ).toBe(1);
    expect(
      check.reusableFor(
        check.change,
        SET.id,
        OTHER_ENTRIES,
        threshold,
        1,
        'passed',
        OWN,
        null,
      ),
    ).toBe(false);
    expect(
      check.reusableFor(
        check.change,
        aSet(1, 'set_other').id,
        ENTRIES,
        threshold,
        1,
        'passed',
        OWN,
        null,
      ),
    ).toBe(false);
  });

  it('is reused while running only by its own pull request, and once finished by any', () => {
    const check = started({ setId: SET.id, setEntries: ENTRIES });
    const threshold = ReplayThreshold.of({
      maxRegressions: 0,
      ceiling: 10,
      currency: 'USD',
      minGain: 0.05,
    });
    const other = PlannedRef.of({ pullRequest: 7 });
    const reusable = (result: 'running' | 'passed', reference: PlannedRef) =>
      check.reusableFor(
        check.change,
        SET.id,
        ENTRIES,
        threshold,
        1,
        result,
        reference,
        null,
      );
    const ofCommit = started({
      setId: SET.id,
      setEntries: ENTRIES,
      ref: PlannedRef.of({ commit: 'abc1234' }),
    });

    expect(reusable('running', OWN)).toBe(true);
    expect(reusable('running', other)).toBe(false);
    expect(reusable('passed', other)).toBe(true);
    expect(
      ofCommit.reusableFor(
        check.change,
        SET.id,
        ENTRIES,
        threshold,
        1,
        'running',
        other,
        null,
      ),
    ).toBe(true);
  });

  it('is reused only when it replays each run as many times as requested, and replays each from 1 to 5 times', () => {
    const check = started({
      setId: SET.id,
      setEntries: ENTRIES,
      repeats: 3,
    });
    const threshold = ReplayThreshold.of({
      maxRegressions: 0,
      ceiling: 10,
      currency: 'USD',
      minGain: 0.05,
    });

    expect(
      check.reusableFor(
        check.change,
        SET.id,
        ENTRIES,
        threshold,
        3,
        'passed',
        OWN,
        null,
      ),
    ).toBe(true);
    expect(
      check.reusableFor(
        check.change,
        SET.id,
        ENTRIES,
        threshold,
        1,
        'passed',
        OWN,
        null,
      ),
    ).toBe(false);
    expect(() => started({ repeats: 0 })).toThrow(InvalidReplayCheckError);
    expect(() => started({ repeats: 6 })).toThrow(InvalidReplayCheckError);
  });

  it('is reused under another min gain, which only reads the gain and is a share above 0 and at most 1', () => {
    const check = started({ setId: SET.id, setEntries: ENTRIES });
    const wider = ReplayThreshold.of({
      maxRegressions: 0,
      ceiling: 10,
      currency: 'USD',
      minGain: 0.1,
    });

    expect(
      check.reusableFor(
        check.change,
        SET.id,
        ENTRIES,
        wider,
        1,
        'passed',
        OWN,
        null,
      ),
    ).toBe(true);
    for (const minGain of [0, -0.1, 1.5, Number.NaN]) {
      expect(() =>
        ReplayThreshold.of({
          maxRegressions: 0,
          ceiling: 10,
          currency: 'USD',
          minGain,
        }),
      ).toThrow(InvalidReplayCheckError);
    }
  });

  it('is outgrown only by a higher written ceiling in its own currency, once its replay or its own baseline spent its ceiling', () => {
    const line = (ceiling: number, currency = 'USD', ceilingSized = false) =>
      ReplayThreshold.of({
        maxRegressions: 0,
        ceiling,
        currency,
        minGain: 0.05,
        ceilingSized,
      });
    const spentReplay = { because: 'over-ceiling', baseline: null } as const;
    const running = replayFor(SET, 'replay_live', 'candidate_live', null, true);
    const spentBaseline = {
      because: 'baseline-unfinished',
      baseline: running.spentSoFarAt(
        Money.of(1, 'USD'),
        Money.of(1, 'USD'),
        NOW,
      ),
    } as const;
    const onSeed = started({
      reused: ReusedReplays.of({
        seed: ReplayId.of('replay_live'),
        parts: [{ replayId: ReplayId.of('replay_searched'), runs: SET.runs }],
      }),
    });

    expect(started().outgrownBy(line(11), spentReplay)).toBe(true);
    expect(started().outgrownBy(line(11), spentBaseline)).toBe(true);

    for (const same of [
      line(10),
      line(9),
      line(11, 'EUR'),
      line(11, 'USD', true),
    ]) {
      expect(started().outgrownBy(same, spentReplay)).toBe(false);
    }
    expect(onSeed.outgrownBy(line(11), spentBaseline)).toBe(false);
    expect(
      started().outgrownBy(line(11), {
        because: 'baseline-unfinished',
        baseline: running,
      }),
    ).toBe(false);
    expect(
      started().outgrownBy(line(11), { because: 'stopped', baseline: null }),
    ).toBe(false);
  });

  it('charges a run without a price its share of the ceiling', () => {
    // The change's 1 repeat and the baseline's 3 share the line's 10: 2.5 and 7.5.
    expect(started().candidateUnpricedRunIn(5).amount).toBe(0.5);
    expect(started().baselineUnpricedRunIn(3).amount).toBe(2.5);
  });

  it('awaits its baseline until it is found or cannot come, and then records that baseline status', () => {
    const check = started();

    expect(check.baseline).toBe('awaiting');
    expect(check.recordBaseline().baseline).toBe('found');
    expect(check.markBaselineUnavailable().baseline).toBe('unavailable');
    expect(check.recordBaseline().markBaselineUnavailable().baseline).toBe(
      'found',
    );
  });

  it('takes a threshold of whole tasks and a ceiling a replay may spend', () => {
    expect(() =>
      ReplayThreshold.of({
        maxRegressions: -1,
        ceiling: 10,
        currency: 'USD',
        minGain: 0.05,
      }),
    ).toThrow(InvalidReplayCheckError);
    expect(() =>
      ReplayThreshold.of({
        maxRegressions: 0,
        ceiling: 0,
        currency: 'USD',
        minGain: 0.05,
      }),
    ).toThrow(InvalidMoneyError);
    expect(
      ReplayThreshold.of({
        maxRegressions: 2,
        ceiling: 5,
        currency: 'eur',
        minGain: 0.05,
      }).allows(2),
    ).toBe(true);
  });
});

describe('ReplayCheck, reusing a search’s replays', () => {
  const [FIRST, SECOND] = SET.runs;
  const reusing = (...runs: RunId[]) =>
    ReusedReplays.of({
      seed: ReplayId.of('replay_seed'),
      parts: [{ replayId: ReplayId.of('replay_searched'), runs }],
    });

  it('replays nothing of its own when the reused replays cover every run of its set', () => {
    expect(
      started({ reused: reusing(FIRST, SECOND), setRuns: SET.runs }).replayId,
    ).toBeNull();
  });

  it('replays only the runs the reused replays miss, against the search’s seed', () => {
    const check = started({ reused: reusing(FIRST), setRuns: SET.runs });

    expect(check.replayId?.value).toBe('replay_1');
    expect(check.runSubsetIn(SET.runs)).toEqual([SECOND]);
    expect(check.pairwiseReferenceFor(ReplayId.of('replay_live'))?.value).toBe(
      'replay_seed',
    );
    expect(check.needsOwnBaseline).toBe(false);
  });

  it('refuses to reuse replays of runs outside its set', () => {
    expect(() =>
      started({ reused: reusing(FIRST, SECOND), setRuns: [FIRST] }),
    ).toThrow(InvalidReplayCheckError);
  });

  it('measures against the seed once its own runs are known, and has no baseline once a reused replay is gone', () => {
    const check = started({ reused: reusing(FIRST), setRuns: SET.runs });

    expect(
      check.settleReusedBaseline({ seed: true, reused: true, own: false })
        .baseline,
    ).toBe('awaiting');
    expect(
      check.settleReusedBaseline({ seed: true, reused: true, own: true })
        .baseline,
    ).toBe('found');
    expect(
      check.settleReusedBaseline({ seed: true, reused: false, own: true })
        .baseline,
    ).toBe('unavailable');
    expect(
      check.settleReusedBaseline({ seed: false, reused: true, own: true })
        .baseline,
    ).toBe('unavailable');
  });

  it('is reused for the same change only while it reuses the same search replays', () => {
    const check = started({ reused: reusing(FIRST), setRuns: SET.runs });
    const reusableWith = (reused: ReusedReplays | null) =>
      check.reusableFor(
        check.change,
        check.setId,
        ENTRIES,
        check.threshold,
        1,
        'passed',
        OWN,
        reused,
      );

    expect(reusableWith(reusing(FIRST))).toBe(true);
    expect(reusableWith(reusing(FIRST, SECOND))).toBe(false);
    expect(reusableWith(null)).toBe(true);
    expect(
      started().reusableFor(
        check.change,
        check.setId,
        ENTRIES,
        check.threshold,
        1,
        'passed',
        OWN,
        reusing(FIRST),
      ),
    ).toBe(false);
  });

  it('measures against a baseline of at least three attempts, which shares the line’s ceiling by repeats, so the check spends at most the ceiling in all (R7-5)', () => {
    const check = started();

    expect(check.baselineRepeats).toBe(3);
    expect(check.candidateCeiling.amount).toBe(2.5);
    expect(check.baselineCeiling.amount).toBe(7.5);
    expect(started({ repeats: 4 }).baselineRepeats).toBe(4);
  });

  it('stops its own replay once it has failed', () => {
    expect(started().stopsItsReplayOn('failed')).toBe(true);
    expect(started().stopsItsReplayOn('running')).toBe(false);
  });
});

describe('ReplayCheck, stopped', () => {
  const own = () => replayFor(SET, 'replay_1', 'candidate_planned', null);
  const baseline = () =>
    replayFor(SET, 'replay_base', 'candidate_live', null, true, 3);
  const stopping = (more: Partial<CheckStopping> = {}): CheckStopping => ({
    result: 'running',
    replay: own(),
    baseline: baseline(),
    baselineMeasuredByOthers: false,
    ...more,
  });

  it('stops its own replay and the baseline it started, recording who asked and when', () => {
    const check = started();
    check.pullEvents();

    const {
      check: stopped,
      replays,
      keptBaseline,
    } = check.stop(stopping(), BY, NOW);

    expect(replays.map((each) => each.id.value)).toEqual([
      'replay_1',
      'replay_base',
    ]);
    expect(keptBaseline).toBe(false);
    expect(stopped.baseline).toBe('unavailable');
    expect(stopped.stoppedAt).toEqual(NOW);
    expect(
      instanceOf(ReplayCheckStopRequested, stopped.pullEvents()[0]).change,
    ).toMatchObject({ resource: 'replay-check', action: 'updated', by: BY });
  });

  it('keeps a baseline another running check measures against, or one a search seeded', () => {
    const shared = started().stop(
      stopping({ baselineMeasuredByOthers: true }),
      BY,
      NOW,
    );

    expect(shared.replays.map((each) => each.id.value)).toEqual(['replay_1']);
    expect(shared.keptBaseline).toBe(true);
    expect(
      started({
        reused: ReusedReplays.of({
          seed: ReplayId.of('replay_base'),
          parts: [
            { replayId: ReplayId.of('replay_searched'), runs: [SET.runs[0]] },
          ],
        }),
      })
        .stop(stopping(), BY, NOW)
        .replays.map((each) => each.id.value),
    ).toEqual(['replay_1']);
  });

  it('stops its baseline still running once its own replay stopped, and refuses once nothing is left or it decided', () => {
    const halted = own().stop(NOW, BY, 'superseded');

    expect(
      started()
        .stop(stopping({ result: 'undecided', replay: halted }), BY, NOW)
        .replays.map((each) => each.id.value),
    ).toEqual(['replay_base']);
    expect(() =>
      started().stop(
        stopping({ result: 'undecided', replay: halted, baseline: null }),
        BY,
        NOW,
      ),
    ).toThrow(ReplayCheckUnstoppableError);
    expect(() =>
      started().stop(stopping({ result: 'passed' }), BY, NOW),
    ).toThrow(/has already ended/);
  });

  it('is stopped, though it waits only for a baseline another running check shares: only its own runs stop (R9-5a)', () => {
    const judged = replayedAs(own(), () => 'completed');
    const check = started().recordBaseline();

    const {
      check: stopped,
      replays,
      keptBaseline,
    } = check.stop(
      stopping({ replay: judged, baselineMeasuredByOthers: true }),
      BY,
      NOW,
    );

    expect(replays).toEqual([]);
    expect(keptBaseline).toBe(true);
    expect(stopped.wasStopped).toBe(true);
    expect(stopped.leftBaselineRunning(baseline())).toBe(true);
    expect(stopped.leftBaselineRunning(null)).toBe(false);
  });

  it('says why a running check has nothing of its own to stop, and that a stopped one has ended', () => {
    const judging = replayedAs(own(), () => 'completed');
    const check = started().recordBaseline();

    expect(() =>
      check.stop(
        stopping({
          replay: judging,
          baseline: replayedAs(baseline(), () => 'completed'),
        }),
        BY,
        NOW,
      ),
    ).toThrow(/only being judged/);
    expect(() =>
      started().stop(stopping(), BY, NOW).check.stop(stopping(), BY, NOW),
    ).toThrow(/has already ended/);
  });

  it('is never a reason to keep a baseline running once stopped, nor reopened by a baseline started after (R9-5a)', () => {
    const shared = baseline();
    const measured = { result: 'running' as const, baseline: shared };
    const running = started();
    const stopped = running.stop(stopping(), BY, NOW).check;
    const at = (minutes: number) => ({
      id: ReplayId.of(`replay_${minutes}`),
      startedAt: new Date(NOW.getTime() + minutes * 60_000),
      current: 'running' as const,
    });
    const later = at(1);
    const earlier = at(-1);

    expect(running.keepsRunning(shared, measured)).toBe(true);
    expect(
      running.keepsRunning(shared, { ...measured, result: 'undecided' }),
    ).toBe(false);
    expect(stopped.keepsRunning(shared, measured)).toBe(false);
    expect(running.baselinesAmong([earlier, later], own())).toEqual([
      earlier,
      later,
    ]);
    expect(stopped.baselinesAmong([earlier, later], own())).toEqual([earlier]);
    expect(stopped.wantsBaselineFor(own())).toBe(false);
  });

  it('replaces an earlier check of another change only at its own station', () => {
    const later = started({
      candidateHashes: StationHashes.of({
        behaviour: '7'.repeat(64),
        scoring: '8'.repeat(64),
      }),
      createdAt: new Date(NOW.getTime() + 60_000),
    });
    const elsewhere = { ...STATION, stationId: StationId.of('station_test') };

    expect(later.supersedes(started())).toBe(true);
    expect(later.supersedes(started({ station: elsewhere }))).toBe(false);
  });

  it('needs a baseline while it waits, and after that only in place of one from before it', () => {
    const waiting = started({ createdAt: new Date(NOW.getTime() + 60_000) });
    const found = waiting.recordBaseline();
    const fromBefore = [baseline()];

    expect(waiting.stillNeedsBaseline(own(), [])).toBe(true);
    expect(found.stillNeedsBaseline(own(), fromBefore)).toBe(true);
    expect(found.stillNeedsBaseline(own(), [])).toBe(false);
    expect(
      started().recordBaseline().stillNeedsBaseline(own(), fromBefore),
    ).toBe(false);
    expect(
      waiting.markBaselineUnavailable().stillNeedsBaseline(own(), fromBefore),
    ).toBe(false);
  });

  it('ends once a later check replaces it before its replay exists, without a person’s stop, and only once', () => {
    const check = started();
    check.pullEvents();
    const superseded = check.superseded(NOW);

    expect(superseded.endedEarly).toBe(true);
    expect(superseded.supersededAt).toEqual(NOW);
    expect(superseded.stoppedAt).toBeNull();
    expect(superseded.baseline).toBe('unavailable');
    expect(superseded.wantsBaselineFor(own())).toBe(false);
    expect(superseded.mayKeepRunning(baseline())).toBe(false);
    expect(superseded.superseded(NOW)).toBe(superseded);
    expect(() =>
      superseded.stop(
        stopping({ result: 'undecided', replay: null, baseline: null }),
        BY,
        NOW,
      ),
    ).toThrow(/has already ended/);
    expect(
      instanceOf(ReplayCheckStopRequested, superseded.pullEvents()[0]).change,
    ).toMatchObject({
      resource: 'replay-check',
      action: 'updated',
      by: ChangeActor.spotlight(check.workspaceId),
    });

    const stopped = started().stop(stopping(), BY, NOW).check;

    expect(stopped.superseded(NOW)).toBe(stopped);
  });

  it('measures against no baseline that was stopped before its replay started, unless that replay started with it', () => {
    const at = (minutes: number, id: string) => ({
      id: ReplayId.of(id),
      startedAt: new Date(NOW.getTime() + minutes * 60_000),
      current: 'stopped' as const,
    });
    const old = at(-2, 'replay_old');
    const its = at(-1, 'replay_its');
    const later = at(1, 'replay_later');

    expect(
      started().baselinesAmong([old, its, later], {
        startedAt: NOW,
        endedAt: null,
        pairwiseReferenceId: ReplayId.of('replay_its'),
      }),
    ).toEqual([its, later]);
  });

  it('stays the answer when only another plan of its own commit replaced it', () => {
    const commit = 'c'.repeat(40);
    const checkAt = (minute: number, of: string | null) =>
      started({
        candidateHashes: StationHashes.of({
          behaviour: String(minute).repeat(64),
          scoring: '9'.repeat(64),
        }),
        createdAt: new Date(NOW.getTime() + minute * 60_000),
        ref: PlannedRef.of({ commit: of, pullRequest: 42 }),
      });
    const check = checkAt(1, commit);
    const beside = checkAt(2, commit);
    const later = checkAt(3, 'd'.repeat(40));
    const running = {
      result: 'running' as const,
      replay: own(),
      baseline: null,
    };
    const stopped = {
      ...running,
      result: 'undecided' as const,
      replay: own().stop(NOW, BY, 'superseded'),
    };

    for (const standing of [running, stopped]) {
      expect(check.wasReplacedAmong([check, beside], check.ref, standing)).toBe(
        false,
      );
      expect(
        check.wasReplacedAmong([check, beside, later], check.ref, standing),
      ).toBe(true);
      expect(check.wasReplacedAmong([check, beside], later.ref, standing)).toBe(
        true,
      );
    }
    expect(
      checkAt(1, null).wasReplacedAmong([checkAt(2, null)], check.ref, stopped),
    ).toBe(true);
  });

  it('gives way to a later push while something of it is yet to be paid for', () => {
    const at = new Date(NOW.getTime() + 60_000);
    const check = started();
    const ran = replayedAs(own(), () => 'completed');
    const waiting = { result: 'running' as const, replay: ran, baseline: null };

    const running = check.replaced({ ...waiting, replay: own() }, at);
    expect(running.replay?.id.value).toBe('replay_1');
    expect(running.check).toBe(check);

    expect(check.replaced({ ...waiting, replay: null }, at)).toMatchObject({
      replay: null,
      check: { supersededAt: at },
    });

    const ended = check.replaced(waiting, at);
    expect(ended.replay).toBeNull();
    expect(ended.check.wasReplacedAfter(ran)).toBe(true);
    expect(ended.check.wantsBaselineFor(ran)).toBe(false);

    for (const goesOn of [
      { ...waiting, baseline: baseline() },
      { ...waiting, result: 'passed' as const, baseline: baseline() },
      { ...waiting, result: 'undecided' as const },
    ]) {
      expect(check.replaced(goesOn, at)).toEqual({ check, replay: null });
    }
  });

  it('answers no more once a later push of its pull request replaced it, or is about to, but stays the answer once a person stopped it', () => {
    const check = started();
    const change = StationHashes.of({
      behaviour: '7'.repeat(64),
      scoring: '9'.repeat(64),
    });
    const later = new Date(NOW.getTime() + 1);
    const next = started({ candidateHashes: change, createdAt: later });
    const elsewhere = started({
      candidateHashes: change,
      createdAt: later,
      ref: PlannedRef.of({ pullRequest: 43 }),
    });
    const running = {
      result: 'running' as const,
      replay: own(),
      baseline: null,
    };
    const halted = {
      ...running,
      result: 'undecided' as const,
      replay: own().stop(NOW, BY, 'superseded'),
    };

    expect(check.wasReplacedAmong([check, elsewhere], check.ref, running)).toBe(
      false,
    );
    expect(check.wasReplacedAmong([check, next], check.ref, running)).toBe(
      true,
    );
    expect(next.wasReplacedAmong([check, next], check.ref, running)).toBe(
      false,
    );
    expect(
      check.wasReplacedAmong([check, next], check.ref, {
        ...running,
        result: 'passed',
      }),
    ).toBe(false);
    expect(check.wasReplacedAmong([check, next], check.ref, halted)).toBe(true);
    expect(check.wasReplacedAmong([check], check.ref, halted)).toBe(false);
    expect(
      check.wasReplacedAmong([check], check.ref, {
        ...halted,
        replay: own().stop(NOW, BY, 'requested'),
      }),
    ).toBe(false);
    expect(
      check
        .stop(stopping(), BY, NOW)
        .check.wasReplacedAmong([check, next], check.ref, halted),
    ).toBe(false);
  });

  it('starts after every check of its pull request, also on a server whose clock is behind', () => {
    const before = new Date(NOW.getTime() - 60_000);

    expect(ReplayCheck.startsAfter([], before)).toEqual(before);
    expect(ReplayCheck.startsAfter([started()], before)).toEqual(
      new Date(NOW.getTime() + 1),
    );
  });

  it('is no reason to keep a baseline running that is scored otherwise', () => {
    const shared = baseline();

    expect(started().mayKeepRunning(shared)).toBe(true);
    expect(
      started({
        liveHashes: StationHashes.of({
          behaviour: '7'.repeat(64),
          scoring: '9'.repeat(64),
        }),
      }).mayKeepRunning(shared),
    ).toBe(false);
  });
});
