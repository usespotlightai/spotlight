import { STATION_CHANGE_REFUSALS } from '@replays/application/contracts/station-change-tests.contract';
import {
  calibrationStartRefusal,
  stationChangeRefusalReason,
} from '@replays/application/rendering/station-change-refusals';
import { fitsMonth } from '@replays/domain/services/search-month';
import { CeilingRaise } from '@replays/domain/value-objects/ceiling-raise.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayCheckId } from '@replays/domain/value-objects/replay-check-id.vo';
import { describe, expect, it } from 'vitest';

const OFF_LIVE = {
  kind: 'replay-off-live',
  shortfalls: ['success'],
  success: 19 / 62,
  discordance: 0.2,
  runs: 62,
  succeeded: 19,
  pairedTasks: 25,
  sentBackRuns: 0,
  sentBackSucceeded: 0,
  sentBackMeasure: 'replays',
  uncorrectedTasks: 31,
  sentBackTasks: 0,
  sidesRead: ['accepted'],
  missedClaims: [],
  referenceMisses: 0,
  minSuccess: 0.7,
  maxSentBackSuccess: 0.3,
  maxDiscordance: 0.2,
  minSideTasks: 5,
} as const;

const NEXT_MONTH = new Date('2026-11-01T00:00:00.000Z');

describe('stationChangeRefusalReason', () => {
  it.each(STATION_CHANGE_REFUSALS)(
    'says in full sentences why %s stops a test',
    (refusal) => {
      const reason = stationChangeRefusalReason(refusal, NEXT_MONTH);

      expect(reason).toMatch(/^[A-Z]/);
      expect(reason).toMatch(/[.\d]$/);
    },
  );

  it('says what replaying the pattern’s tasks first would cost against the seed’s share of the ceiling (DOP-10)', () => {
    expect(
      stationChangeRefusalReason('pattern-unaffordable', NEXT_MONTH, {
        patternCost: {
          tasks: 10,
          runs: 20,
          perRun: Money.of(0.15, 'USD'),
          needed: Money.of(3, 'USD'),
          judging: null,
          ceiling: Money.of(2, 'USD'),
        },
      }),
    ).toBe(
      'A search first replays the pattern’s 10 tasks twice each, 20 runs, to tell whether the live config shows it. At about 0.15 USD a run that needs about 3.00 USD, more than the seed’s share of the search ceiling, 2.00 USD. Judging isn’t priced yet. Raise the search ceiling of the station or the line in Terraform.',
    );
    expect(
      stationChangeRefusalReason('pattern-unaffordable', NEXT_MONTH, {
        patternCost: {
          tasks: 10,
          runs: 20,
          perRun: Money.of(0.15, 'USD'),
          needed: Money.of(3, 'USD'),
          judging: Money.of(4.6, 'USD'),
          ceiling: Money.of(2, 'USD'),
          searchCeiling: Money.of(15, 'USD'),
          searchCeilingNow: Money.of(10, 'USD'),
        },
      }),
    ).toMatch(
      /search ceiling, 2\.00 USD\. Judging them takes about 4\.60 USD more of that ceiling\. Raise the search ceiling of the station or the line in Terraform to about 15\.00 USD; it is 10\.00 USD\.$/,
    );
  });

  it('names no ceiling for the pattern’s tasks that nobody can set', () => {
    expect(
      stationChangeRefusalReason('pattern-unaffordable', NEXT_MONTH, {
        patternCost: {
          tasks: 10,
          runs: 20,
          perRun: Money.of(15, 'USD'),
          needed: Money.of(300, 'USD'),
          judging: null,
          ceiling: Money.of(2, 'USD'),
          searchCeiling: Money.of(1001, 'USD'),
          searchCeilingNow: Money.of(10, 'USD'),
        },
      }),
    ).toMatch(
      /Raise the search ceiling of the station or the line in Terraform; it is 10\.00 USD\. A search ceiling goes up to 1,000 USD, so lower the iterations or the candidates per iteration too\.$/,
    );
  });

  it('says how many control tasks gate (b) has and needs at the measured A/A discordance (DOP-74)', () => {
    expect(
      stationChangeRefusalReason('control-underpowered', NEXT_MONTH, {
        control: {
          tasks: 12,
          outsidePattern: true,
          needed: 31,
          discordance: 0.18,
          margin: 0.1,
        },
      }),
    ).toBe(
      "The replay set has 12 tasks outside the pattern; bounding how much a candidate could lose within the line's margin of 10% needs 31, at the live config's A/A discordance of 18% (gate (b)). Please let the replay set grow, start a calibration so the bound is sized from this station, or raise catastrophe_margin in the search block of the line.",
    );
  });

  it('counts every task as control when gate (b) bounds a loss on all of them (R11-P1-77)', () => {
    expect(
      stationChangeRefusalReason('control-underpowered', NEXT_MONTH, {
        control: {
          tasks: 30,
          outsidePattern: false,
          needed: 31,
          discordance: 0.18,
          margin: 0.1,
        },
      }),
    ).toMatch(/^The replay set has 30 tasks; bounding/);
  });

  it('says a new live config waits for runs of its own, as no run of the replaced one prices it (DOP-43)', () => {
    expect(
      stationChangeRefusalReason('awaiting-live-runs', NEXT_MONTH, {
        liveRuns: { runs: 1, needed: 3 },
      }),
    ).toBe(
      'The live config of the station changed, and only 1 run of it has ended live so far. Runs of an earlier config do not tell what replaying this one costs, so Spotlight waits for 3 of its own before it calibrates the station. Once they have ended, the next search calibrates the station by itself.',
    );
    expect(
      calibrationStartRefusal({
        outcome: 'awaiting-live-runs',
        runs: 0,
        needed: 3,
      }),
    ).toBe(
      'The live config of the station changed, and no run of it has ended live yet. Runs of an earlier config do not tell what replaying this one costs, so Spotlight waits for 3 of its own before it calibrates the station. Please start the calibration again once they have ended.',
    );
  });

  it('says a station judged on the handover question calibrates only once people sent back enough of its first runs (R10)', () => {
    expect(
      calibrationStartRefusal({
        outcome: 'too-few-sent-back',
        sentBack: 0,
        minSideTasks: 5,
      }),
    ).toBe(
      'Calibrating this station needs runs people sent back. Sent back: 0 of 5 needed. Please send back first runs the station gets wrong.',
    );
  });

  it('says a calibration cannot read either side when too few first runs were accepted or sent back (DOP-56, DOP-61)', () => {
    expect(
      calibrationStartRefusal({
        outcome: 'too-few-tasks',
        tasks: 17,
        uncorrected: 4,
        sentBack: 4,
        minTasks: 10,
        minSideTasks: 5,
      }),
    ).toBe(
      'The replay set of the station has 17 tasks, but too few of their first runs at the station were decided to read a calibration: people accepted 4 as the first run left the work and sent back or corrected 4; Spotlight reads a side once it has 5 tasks and needs 10 across both. Please let more tasks be decided at this station on their first run, accepted or sent back, then start the calibration again.',
    );
  });

  it('asks to raise the replay_check ceiling to what runs and judging them need together (R10-21)', () => {
    expect(
      calibrationStartRefusal({
        outcome: 'ceiling-too-low',
        perRun: Money.of(0.25, 'USD'),
        pricedFrom: 'replay',
        needed: Money.of(15, 'USD'),
        judging: Money.of(10, 'USD'),
        ceiling: Money.of(4, 'USD'),
        tasks: 10,
        raise: null,
      }),
    ).toBe(
      'A run of the live config cost about 0.25 USD when it was last replayed. A calibration replays the set’s 10 tasks twice and judges each run twice, which needs about 15.00 USD with room for dearer runs, 10.00 USD of it for judging; the ceiling of the replay_check of the line is 4.00 USD. Please raise it in Terraform.',
    );
  });

  it('says only the need and the ceiling when Spotlight offers to raise it (R11 F11)', () => {
    expect(
      calibrationStartRefusal({
        outcome: 'ceiling-too-low',
        perRun: Money.of(0.25, 'USD'),
        pricedFrom: 'replay',
        needed: Money.of(31.82, 'USD'),
        judging: null,
        ceiling: Money.of(8, 'USD'),
        tasks: 10,
        raise: CeilingRaise.of({
          ceiling: 'replay_check',
          onStation: false,
          written: Money.of(8, 'USD'),
          needed: Money.of(31.82, 'USD'),
        }),
      }),
    ).toBe(
      'A calibration needs about 31.82 USD, over the 8.00 USD replay_check ceiling.',
    );
  });

  it('says judging is not priced yet rather than leaving it out (R10-13 follow-up)', () => {
    expect(
      calibrationStartRefusal({
        outcome: 'ceiling-too-low',
        perRun: Money.of(0.25, 'USD'),
        pricedFrom: 'replay',
        needed: Money.of(5, 'USD'),
        judging: null,
        ceiling: Money.of(4, 'USD'),
        tasks: 10,
        raise: null,
      }),
    ).toMatch(/Please raise it in Terraform\. Judging isn’t priced yet\.$/);
  });

  it('says whether a replay or live runs of the config priced it (DOP-43)', () => {
    const shortfall = {
      perRun: Money.of(2.08, 'USD'),
      needed: Money.of(52, 'USD'),
      ceiling: Money.of(10, 'USD'),
      comparedTasks: 5,
      calibratedTasks: 10,
      patternTasks: 0,
      judging: null,
    };

    expect(
      stationChangeRefusalReason('ceiling-too-low', NEXT_MONTH, {
        shortfall: { ...shortfall, pricedFrom: 'live-runs' },
      }),
    ).toMatch(
      /^A run of the live config cost about 2\.08 USD live; it has not been replayed yet\. The search first calibrates/,
    );
    expect(
      stationChangeRefusalReason('ceiling-too-low', NEXT_MONTH, {
        shortfall: { ...shortfall, pricedFrom: 'replay' },
      }),
    ).toMatch(
      /^A run of the live config cost about 2\.08 USD when it was last replayed\./,
    );
  });

  it('names one ceiling for calibrating first and comparing, so a person raises it once (DOP-54)', () => {
    expect(
      stationChangeRefusalReason('ceiling-too-low', NEXT_MONTH, {
        shortfall: {
          perRun: Money.of(0.82, 'USD'),
          pricedFrom: 'live-runs',
          needed: Money.of(35.54, 'USD'),
          ceiling: Money.of(10, 'USD'),
          comparedTasks: 5,
          calibratedTasks: 10,
          patternTasks: 3,
          judging: null,
        },
      }),
    ).toBe(
      'A run of the live config cost about 0.82 USD live; it has not been replayed yet. The search first calibrates the station, which replays at least 10 tasks twice, replays the pattern’s 3 tasks twice each and compares the change with the live config on at least 5 searched tasks; all of it needs a search ceiling of about 35.54 USD; the ceiling is 10.00 USD. Judging isn’t priced yet. Please raise the search ceiling in the search policy of the line.',
    );
  });

  it('says how much of the search ceiling it needs is for judging, and names the month the check admits by (R10-21)', () => {
    const shortfall = {
      perRun: Money.of(0.32, 'USD'),
      pricedFrom: 'replay' as const,
      needed: Money.of(24.83, 'USD'),
      ceiling: Money.of(8, 'USD'),
      comparedTasks: 5,
      calibratedTasks: 10,
      patternTasks: 3,
      judging: Money.of(13.11, 'USD'),
    };
    const month = {
      pool: 'search' as const,
      committed: Money.of(5, 'USD'),
      ceiling: Money.of(12, 'USD'),
      planned: Money.of(8, 'USD'),
      sizedFrom: null,
    };
    const reason = stationChangeRefusalReason('ceiling-too-low', NEXT_MONTH, {
      shortfall,
      month,
    });

    expect(reason).toContain(
      'needs a search ceiling of about 24.83 USD, 13.11 USD of it for judging; the ceiling is 8.00 USD. Please raise the search ceiling',
    );
    // The month admits a search by its ceiling alone, as fitsMonth does: the figure is the least that admits it.
    expect(reason).toContain(
      'raise monthly_ceiling to at least 29.83 USD too.',
    );
    expect(
      fitsMonth(
        {
          search: Money.of(29.83, 'USD'),
          canary: Money.none('USD'),
          canaryMonth: 'written',
          sizedFrom: null,
        },
        { search: month.committed, canary: Money.none('USD') },
        'search',
        shortfall.needed,
      ),
    ).toBe(true);
    expect(
      stationChangeRefusalReason('ceiling-too-low', NEXT_MONTH, {
        shortfall,
        month: { ...month, ceiling: Money.of(29.83, 'USD') },
      }),
    ).not.toContain('monthly_ceiling');
  });

  it('says when no search ceiling is high enough for the search as planned', () => {
    expect(
      stationChangeRefusalReason('ceiling-too-low', NEXT_MONTH, {
        shortfall: {
          perRun: Money.of(40, 'USD'),
          pricedFrom: 'replay',
          needed: Money.of(1800, 'USD'),
          ceiling: Money.of(100, 'USD'),
          comparedTasks: 5,
          calibratedTasks: null,
          patternTasks: 0,
          judging: null,
        },
      }),
    ).toContain(
      'A search ceiling goes up to 1,000 USD, so lower the iterations or the candidates per iteration too.',
    );
  });

  it('says a raised search ceiling also needs a higher monthly ceiling when the month cannot hold it (DOP-54)', () => {
    const shortfall = {
      perRun: Money.of(0.82, 'USD'),
      pricedFrom: 'replay' as const,
      needed: Money.of(35.54, 'USD'),
      ceiling: Money.of(30, 'USD'),
      comparedTasks: 5,
      calibratedTasks: null,
      patternTasks: 0,
      judging: null,
    };
    const month = {
      pool: 'search' as const,
      committed: Money.of(44.96, 'USD'),
      ceiling: Money.of(70, 'USD'),
      planned: Money.of(30, 'USD'),
      sizedFrom: null,
    };

    expect(
      stationChangeRefusalReason('ceiling-too-low', NEXT_MONTH, {
        shortfall,
        month,
      }),
    ).toContain(
      'The search compares the change with the live config on at least 5 searched tasks; that needs a search ceiling of about 35.54 USD; the ceiling is 30.00 USD. Judging isn’t priced yet. Please raise the search ceiling in the search policy of the line. This month the line committed 44.96 USD of its 70.00 USD monthly_ceiling, so raise monthly_ceiling to at least 80.50 USD too.',
    );
    expect(
      stationChangeRefusalReason('ceiling-too-low', NEXT_MONTH, {
        shortfall,
        month: { ...month, ceiling: Money.of(90, 'USD') },
      }),
    ).not.toContain('monthly_ceiling');
  });

  it('names what holds the replay set in use, and that Spotlight asks again once it lets go (DOP-46)', () => {
    expect(
      stationChangeRefusalReason('replay-set-in-use', NEXT_MONTH, {
        holder: { kind: 'check', id: ReplayCheckId.of('check_1') },
      }),
    ).toBe(
      'The replay set of the station is still in use by the replay check check_1, so it cannot take in the pattern’s tasks yet. Once the check lets go of the set, a line that searches by itself asks for the search again; otherwise, file the pattern again then.',
    );
  });

  it('points to Spotlight’s revert of a worse change: open first, or closed while the change is still live (R11-P3-45)', () => {
    const url = 'https://github.com/acme/config/pull/8';
    const month = {
      pool: 'search' as const,
      committed: Money.of(0, 'USD'),
      ceiling: Money.of(150, 'USD'),
      planned: Money.of(166, 'USD'),
      sizedFrom: null,
    };

    expect(
      stationChangeRefusalReason('pull-request-open', NEXT_MONTH, {
        revert: { open: true, url },
      }),
    ).toBe(
      `Spotlight proposes reverting the change that made the station worse in ${url}; a person must merge or close it first.`,
    );
    expect(
      stationChangeRefusalReason('monthly-ceiling', NEXT_MONTH, {
        month,
        revert: { open: false, url },
      }),
    ).toBe(
      `No month at 150.00 USD monthly_ceiling holds this search's smallest plan of 166.00 USD; raise monthly_ceiling to at least 166.00 USD; or reopen and merge the revert in ${url}, so the next search starts from the config before the change.`,
    );
  });

  it('names the day the next month starts once the monthly ceiling is reached', () => {
    expect(stationChangeRefusalReason('monthly-ceiling', NEXT_MONTH)).toBe(
      'The searches of the line reached their monthly ceiling until 2026-11-01.',
    );
  });

  it('names in one sentence what the search needs, what the month has left, until when, and the setting that makes room (R11-P3-28)', () => {
    const month = {
      pool: 'search' as const,
      committed: Money.of(46.64, 'USD'),
      ceiling: Money.of(150, 'USD'),
      planned: Money.of(129, 'USD'),
      sizedFrom: Money.of(69.76, 'USD'),
    };

    expect(
      stationChangeRefusalReason('monthly-ceiling', NEXT_MONTH, { month }),
    ).toBe(
      "This search needs 129.00 USD, but the line's searches have 103.36 USD of 150.00 USD monthly_ceiling left until 2026-11-01; set monthly_ceiling to at least 175.64 USD.",
    );
    expect(
      stationChangeRefusalReason('monthly-ceiling', NEXT_MONTH, {
        month: {
          ...month,
          pool: 'canary',
          ceiling: Money.of(40, 'USD'),
          committed: Money.of(45, 'USD'),
        },
      }),
    ).toBe(
      "No month at 40.00 USD canary_monthly_ceiling holds this search's smallest plan of 129.00 USD; raise canary_monthly_ceiling to at least 129.00 USD.",
    );
    expect(
      stationChangeRefusalReason('monthly-ceiling', NEXT_MONTH, {
        month: { ...month, pool: 'canary', canaryMonth: 'sized' },
      }),
    ).toContain('set monthly_ceiling to at least 175.64 USD');
  });

  it('says what the scheduled search holds of the month only where the search asked for fits once that one ends', () => {
    const room = (committed: number, keeps: Money) =>
      stationChangeRefusalReason('monthly-ceiling', NEXT_MONTH, {
        month: {
          pool: 'search',
          committed: Money.of(committed, 'USD'),
          ceiling: Money.of(100, 'USD'),
          planned: Money.of(60, 'USD'),
          sizedFrom: null,
        },
        scheduledKeeps: keeps,
      });
    const plain =
      /^This search needs 60\.00 USD, but the line's searches have \d+\.00 USD of 100\.00 USD monthly_ceiling left until 2026-11-01; raise monthly_ceiling to at least \d+\.00 USD\.$/;

    expect(room(60, Money.of(59, 'USD'))).toBe(
      "This search needs 60.00 USD, but the line's searches have 40.00 USD of 100.00 USD monthly_ceiling left until 2026-11-01. The scheduled search of the station goes on and holds up to 59.00 USD of it until it ends: ask for this again then, or raise monthly_ceiling to at least 120.00 USD.",
    );
    expect(room(60, Money.of(20, 'USD'))).toContain('holds up to 20.00 USD');
    expect(room(60, Money.of(19, 'USD'))).toMatch(plain);
    // A month over its ceiling has less to give back than what the search holds.
    expect(room(130, Money.of(70, 'USD'))).toMatch(plain);
    expect(room(60, Money.of(59, 'EUR'))).toMatch(plain);
  });

  it('says that the station changed, and names no running search, when none could start for that', () => {
    expect(
      stationChangeRefusalReason('search-running', NEXT_MONTH, {
        keptChanging: true,
      }),
    ).toBe(
      'The station changed while the search was starting, so it did not start. Please ask for it again.',
    );
  });

  it('says plainly that no month holds a search whose smallest plan is more than the whole month (R11-P3-31)', () => {
    expect(
      stationChangeRefusalReason('monthly-ceiling', NEXT_MONTH, {
        month: {
          pool: 'search',
          committed: Money.of(46.74, 'USD'),
          ceiling: Money.of(150, 'USD'),
          planned: Money.of(171, 'USD'),
          sizedFrom: Money.of(71.31, 'USD'),
        },
      }),
    ).toBe(
      "No month at 150.00 USD monthly_ceiling holds this search's smallest plan of 171.00 USD; set monthly_ceiling to at least 171.00 USD.",
    );
  });

  it('says when the request limit resets and which setting raises it', () => {
    expect(
      stationChangeRefusalReason('request-limit', NEXT_MONTH, {
        requestLimit: {
          perDay: 3,
          resetsAt: new Date('2026-10-30T00:00:00.000Z'),
        },
      }),
    ).toBe(
      'The station took the most requested tests for today. Maximum requests a day: 3. The count resets at 2026-10-30 00:00 UTC. To allow more, set requests_per_day in the search block of the station or of the line in Terraform.',
    );
  });

  it('says how often the judge agreed with itself and which claims changed most, when it knows', () => {
    expect(
      stationChangeRefusalReason('judge-unstable', NEXT_MONTH, {
        warning: { kind: 'judge-unstable', agreement: 13 / 18, compared: 18 },
        claimFlips: [
          { claim: 'Each finding is real.', flipped: 5 },
          { claim: 'Each finding says where it is.', flipped: 4 },
          { claim: 'A fault went back to Implementation.', flipped: 3 },
          { claim: 'The note is short.', flipped: 1 },
        ],
      }),
    ).toBe(
      'The judge of the station does not give the same verdict twice for the same run. Calibration judged 18 runs twice, and the two verdicts agreed for 13 of them (72%). Spotlight needs at least 80%. The claims whose result changed most between the two verdicts: “Each finding is real.” in 5 runs; “Each finding says where it is.” in 4 runs; “A fault went back to Implementation.” in 3 runs. Please make the claims of the judge more exact.',
    );
    expect(stationChangeRefusalReason('judge-unstable', NEXT_MONTH)).toBe(
      'The judge of the station does not give the same verdict twice for the same run. Please make the claims of the judge more exact.',
    );
  });

  it('says how replay of the live config compared with live acceptance, when it knows', () => {
    expect(
      stationChangeRefusalReason('replay-off-live', NEXT_MONTH, {
        warning: OFF_LIVE,
      }),
    ).toBe(
      'Replays of the live config do not agree with what people decided on its first runs, so Spotlight cannot trust replay scores at this station. The judge fails work people accepted (43 of 62 replays of first runs they accepted as they were; Spotlight needs at least 70% to succeed). Two replays of the same task disagreed on 20% of 25 tasks, within the 20% Spotlight allows. The reading decided on the accepted side alone: no task had a first run people sent back or corrected, and a side needs 5. Please loosen the claims the judge fails on accepted work to what the team accepts, or fix what makes replays fail where live runs passed, then start a calibration again.',
    );
  });

  it('leads with the A/A disagreement and asks to fix it when only that fell short (DOP-50)', () => {
    expect(
      stationChangeRefusalReason('replay-off-live', NEXT_MONTH, {
        warning: {
          ...OFF_LIVE,
          shortfalls: ['discordance'],
          success: 0.75,
          discordance: 0.5,
          runs: 20,
          succeeded: 15,
          pairedTasks: 10,
        },
      }),
    ).toBe(
      'Replays of the live config do not agree with what people decided on its first runs, so Spotlight cannot trust replay scores at this station. Two replays of the same task disagreed on 50% of 10 tasks; Spotlight allows at most 20%. Replays of first runs people accepted succeeded in 75% of 20 runs, enough against the 70% Spotlight needs. The reading decided on the accepted side alone: no task had a first run people sent back or corrected, and a side needs 5. Please make two replays of the same task end alike: the judge and the check of the station must give the same result for the same work, then start a calibration again.',
    );
  });

  it('shows a figure that is enough on its own side of the bar', () => {
    const reason = stationChangeRefusalReason('replay-off-live', NEXT_MONTH, {
      warning: {
        ...OFF_LIVE,
        shortfalls: ['discordance'],
        discordance: 0.5,
        success: 31 / 44,
        runs: 44,
        succeeded: 31,
        sentBackRuns: 44,
        sentBackSucceeded: 13,
        sidesRead: ['accepted', 'sent-back'],
      },
    });

    expect(reason).toContain(
      'succeeded in 70.5% of 44 runs, enough against the 70%',
    );
    expect(reason).toContain(
      'The judge passed 29.5% of 44 replays of first runs people sent back, within the 30%',
    );
  });

  it('asks to fix both when success and the A/A disagreement fell short (DOP-50)', () => {
    expect(
      stationChangeRefusalReason('replay-off-live', NEXT_MONTH, {
        warning: {
          ...OFF_LIVE,
          shortfalls: ['success', 'discordance'],
          success: 0.5,
          discordance: 0.5,
          runs: 20,
          succeeded: 10,
          pairedTasks: 10,
        },
      }),
    ).toContain(
      'or fix what makes replays fail where live runs passed, and make two replays of the same task end alike',
    );
  });

  it('names the claims a judge stricter than the team fails on accepted work (DOP-61)', () => {
    expect(
      stationChangeRefusalReason('replay-off-live', NEXT_MONTH, {
        warning: {
          ...OFF_LIVE,
          success: 12 / 30,
          runs: 30,
          succeeded: 12,
          pairedTasks: 10,
          uncorrectedTasks: 10,
          missedClaims: [
            {
              claim: 'Adds tests that fail without it.',
              failed: 17,
              mustHold: false,
            },
          ],
        },
      }),
    ).toBe(
      'Replays of the live config do not agree with what people decided on its first runs, so Spotlight cannot trust replay scores at this station. The judge fails work people accepted (18 of 30 replays of first runs they accepted as they were; Spotlight needs at least 70% to succeed) — the claim “Adds tests that fail without it.” (failed in 17) may be stricter than the team. Two replays of the same task disagreed on 20% of 10 tasks, within the 20% Spotlight allows. The reading decided on the accepted side alone: no task had a first run people sent back or corrected, and a side needs 5. Please loosen the claims the judge fails on accepted work to what the team accepts, or fix what makes replays fail where live runs passed, then start a calibration again.',
    );
  });

  it('says a judge looser than the team passes work people sent back, and that it read only that side (DOP-61)', () => {
    expect(
      stationChangeRefusalReason('replay-off-live', NEXT_MONTH, {
        warning: {
          ...OFF_LIVE,
          shortfalls: ['sent-back'],
          success: 5 / 6,
          discordance: 0.1,
          runs: 6,
          succeeded: 5,
          pairedTasks: 30,
          uncorrectedTasks: 3,
          sentBackRuns: 27,
          sentBackSucceeded: 15,
          sentBackTasks: 27,
          sentBackMeasure: 'own-work',
          sidesRead: ['sent-back'],
        },
      }),
    ).toBe(
      'Replays of the live config do not agree with what people decided on its first runs, so Spotlight cannot trust replay scores at this station. The judge passes work people sent back (it passed 15 of 27 runs people sent back, as they received them; Spotlight allows at most 30%). Two replays of the same task disagreed on 10% of 30 tasks, within the 20% Spotlight allows. The reading decided on the sent-back side alone: people accepted only 3 tasks as their first run left the work, and a side needs 5. Please give the judge a claim for what people send work back for, so it fails that work too, then start a calibration again.',
    );
  });

  it('says what each side of an off-live reading measured: replays of accepted work, the judge’s verdict on work sent back (R11-P3-18)', () => {
    const said = stationChangeRefusalReason('replay-off-live', NEXT_MONTH, {
      warning: {
        ...OFF_LIVE,
        shortfalls: ['discordance'],
        success: 0.9,
        runs: 20,
        succeeded: 18,
        uncorrectedTasks: 10,
        sentBackRuns: 10,
        sentBackSucceeded: 1,
        sentBackTasks: 10,
        sentBackMeasure: 'own-work',
        sidesRead: ['accepted', 'sent-back'],
      },
    });

    expect(said).toContain(
      'Replays of first runs people accepted succeeded in 90% of 20 runs, enough against the 70% Spotlight needs.',
    );
    expect(said).toContain(
      'The judge passed 10% of 10 runs people sent back, as they received them, within the 30% Spotlight allows.',
    );
  });

  it('says how many tasks were replayed twice, or that the set is too small, when replay is uncalibrated', () => {
    const warning = {
      kind: 'replay-uncalibrated' as const,
      pairedTasks: 6,
      minTasks: 10,
      tasks: 30,
      uncorrectedTasks: 30,
      sentBackTasks: 0,
      minSideTasks: 5,
      measured: false,
    };

    expect(
      stationChangeRefusalReason('replay-uncalibrated', NEXT_MONTH, {
        warning,
      }),
    ).toContain(
      'A replay of the live config scored 6 tasks twice; Spotlight needs at least 10.',
    );
    expect(
      stationChangeRefusalReason('replay-uncalibrated', NEXT_MONTH, {
        warning: { ...warning, tasks: 8 },
      }),
    ).toContain('The replay set has 8 tasks;');
  });

  it('asks for first runs people decided when too few were on either side to read (DOP-56, DOP-61)', () => {
    const warning = {
      kind: 'replay-uncalibrated' as const,
      pairedTasks: 0,
      minTasks: 10,
      tasks: 17,
      uncorrectedTasks: 4,
      sentBackTasks: 3,
      minSideTasks: 5,
      measured: false,
    };

    expect(
      stationChangeRefusalReason('replay-uncalibrated', NEXT_MONTH, {
        warning,
      }),
    ).toBe(
      'Spotlight cannot tell whether replays of the live config agree with what people decided on its first runs: the replay set of the station has 17 tasks, but too few of their first runs at the station were decided to read a calibration: people accepted 4 as the first run left the work and sent back or corrected 3; Spotlight reads a side once it has 5 tasks and needs 10 across both. Please let more tasks be decided at this station on their first run, accepted or sent back; once enough are, the next search calibrates the station by itself.',
    );
    expect(
      stationChangeRefusalReason('replay-uncalibrated', NEXT_MONTH, {
        warning: { ...warning, pairedTasks: 17, measured: true },
      }),
    ).toContain(
      'accepted or sent back; then start a calibration of the station.',
    );
  });

  it('asks for accepted tasks, not a calibration, while the replay set is too small (DOP-29)', () => {
    const warning = {
      kind: 'replay-uncalibrated' as const,
      pairedTasks: 0,
      minTasks: 10,
      tasks: 7,
      uncorrectedTasks: 7,
      sentBackTasks: 0,
      minSideTasks: 5,
      measured: false,
    };

    expect(
      stationChangeRefusalReason('replay-uncalibrated', NEXT_MONTH, {
        warning,
      }),
    ).toBe(
      'Spotlight cannot tell whether replays of the live config agree with what people decided on its first runs: too few tasks were replayed twice. The replay set has 7 tasks; Spotlight needs at least 10 replayed twice. Merge or accept 3 more tasks at this station. Once the replay set has 10, the next search calibrates the station by itself.',
    );
    expect(
      stationChangeRefusalReason('replay-uncalibrated', NEXT_MONTH, {
        warning: { ...warning, pairedTasks: 7, measured: true },
      }),
    ).toContain(
      'Merge or accept 3 more tasks at this station, then start a calibration of the station: the last one replayed 7 tasks twice.',
    );
  });

  it('says how many tasks the set has and how many more must be accepted when it is too small to split', () => {
    expect(
      stationChangeRefusalReason('set-too-small', NEXT_MONTH, {
        setTasks: { tasks: 3, outsidePattern: false },
      }),
    ).toBe(
      'The replay set of the station has 3 tasks to measure a change on; Spotlight needs at least 5. Merge or accept 2 more tasks at this station. Once the set has 5, searches can start again.',
    );
    expect(
      stationChangeRefusalReason('set-too-small', NEXT_MONTH, {
        setTasks: { tasks: 4, outsidePattern: true },
      }),
    ).toContain(
      'The replay set of the station has 4 tasks outside the pattern’s own to measure a change on;',
    );
    expect(stationChangeRefusalReason('set-too-small', NEXT_MONTH)).toBe(
      'The replay set of the station has too few tasks to measure a change. Spotlight needs at least 5. Please merge or accept more tasks at this station.',
    );
  });

  // DOP-72: the noise refusal reads A/A as calibration does, in the same words.
  it('says how often two replays of the same task disagreed when it refuses a noisy set', () => {
    expect(
      stationChangeRefusalReason('noisy', NEXT_MONTH, {
        warning: {
          kind: 'noisy',
          discordantTasks: 9,
          pairedTasks: 18,
          maxDiscordance: 0.2,
        },
      }),
    ).toBe(
      'Two replays of the live config on the same task disagree too often, so Spotlight cannot tell configs apart on the replay set. Two replays of the same task disagreed on 50% of 18 tasks; Spotlight allows at most 20%. Please make two replays of the same task end alike: the judge and the check of the station must give the same result for the same work.',
    );
  });
});
