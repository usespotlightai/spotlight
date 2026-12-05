import { STATION_CHANGE_REFUSALS } from '@replays/application/contracts/station-change-tests.contract';
import {
  calibrationStartRefusal,
  stationChangeRefusalReason,
} from '@replays/application/rendering/station-change-refusals';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayCheckId } from '@replays/domain/value-objects/replay-check-id.vo';
import { describe, expect, it } from 'vitest';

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
          ceiling: Money.of(2, 'USD'),
        },
      }),
    ).toBe(
      'A search first replays the pattern’s 10 tasks twice each, 20 runs, to tell whether the live config shows it. At about 0.15 USD a run that needs about 3.00 USD, more than the seed’s share of the search ceiling, 2.00 USD. Raise the search ceiling of the station or the line in Terraform.',
    );
    expect(
      stationChangeRefusalReason('pattern-unaffordable', NEXT_MONTH, {
        patternCost: {
          tasks: 10,
          runs: 20,
          perRun: Money.of(0.15, 'USD'),
          needed: Money.of(3, 'USD'),
          ceiling: Money.of(2, 'USD'),
          searchCeiling: Money.of(15, 'USD'),
          searchCeilingNow: Money.of(10, 'USD'),
        },
      }),
    ).toMatch(
      /Raise the search ceiling of the station or the line in Terraform to about 15\.00 USD; it is 10\.00 USD\.$/,
    );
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

  it('says a calibration cannot read success when people corrected most tasks before accepting them (DOP-56)', () => {
    expect(
      calibrationStartRefusal({
        outcome: 'too-few-tasks',
        tasks: 17,
        uncorrected: 6,
        minTasks: 10,
      }),
    ).toBe(
      "The replay set of the station has 17 tasks, but people accepted only 6 of them as the station's first run left the work; the others were corrected first or came back to the station for another round, which a replay cannot see, and Spotlight reads replay success on at least 10 accepted that way. Please let more tasks be accepted at this station on their first run, without a correction, then start the calibration again.",
    );
  });

  it('says whether a replay or live runs of the config priced it (DOP-43)', () => {
    const shortfall = {
      perRun: Money.of(2.08, 'USD'),
      needed: Money.of(52, 'USD'),
      ceiling: Money.of(10, 'USD'),
      comparedTasks: 5,
      calibratedTasks: 10,
      patternTasks: 0,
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
        },
      }),
    ).toBe(
      'A run of the live config cost about 0.82 USD live; it has not been replayed yet. The search first calibrates the station, which replays at least 10 tasks twice, replays the pattern’s 3 tasks twice each and compares the change with the live config on at least 5 searched tasks; all of it needs a search ceiling of about 35.54 USD; the ceiling is 10.00 USD. Please raise the search ceiling in the search policy of the line.',
    );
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
      'The search compares the change with the live config on at least 5 searched tasks; that needs a search ceiling of about 35.54 USD; the ceiling is 30.00 USD. Please raise the search ceiling in the search policy of the line. This month the line committed 44.96 USD of its 70.00 USD monthly_ceiling, so raise monthly_ceiling to at least 80.50 USD too.',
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

  it('names the day the next month starts once the monthly ceiling is reached', () => {
    expect(stationChangeRefusalReason('monthly-ceiling', NEXT_MONTH)).toBe(
      'The searches of the line reached their monthly ceiling. Next month starts: 2026-11-01.',
    );
  });

  it('says what the month committed and which setting raises a written, sized or canary ceiling', () => {
    const month = {
      pool: 'search' as const,
      committed: Money.of(45, 'USD'),
      ceiling: Money.of(50, 'USD'),
      planned: Money.of(10, 'USD'),
      sizedFrom: null,
    };

    expect(
      stationChangeRefusalReason('monthly-ceiling', NEXT_MONTH, { month }),
    ).toBe(
      'The searches of the line reached their monthly ceiling: 45.00 USD committed of 50.00 USD, and the next one plans up to 10.00 USD. It needs a monthly ceiling of at least 55.00 USD. Next month starts: 2026-11-01. To allow more, raise monthly_ceiling in the search block of the line in Terraform.',
    );
    expect(
      stationChangeRefusalReason('monthly-ceiling', NEXT_MONTH, {
        month: { ...month, needs: Money.of(35.54, 'USD') },
      }),
    ).toContain(
      'A search here needs a search ceiling of about 35.54 USD, more than the 10.00 USD planned, so it needs a monthly ceiling of at least 80.54 USD, and the search ceiling raised too.',
    );
    expect(
      stationChangeRefusalReason('monthly-ceiling', NEXT_MONTH, {
        month: {
          ...month,
          ceiling: Money.of(150, 'USD'),
          committed: Money.of(145, 'USD'),
          sizedFrom: Money.of(124.56, 'USD'),
        },
      }),
    ).toContain(
      "Spotlight sized it at 20% of the 124.56 USD the line's task runs cost over the last 30 days, at least 150 and at most 1,000. Next month starts: 2026-11-01. To allow more, set monthly_ceiling",
    );
    expect(
      stationChangeRefusalReason('monthly-ceiling', NEXT_MONTH, {
        month: { ...month, pool: 'canary', ceiling: Money.of(40, 'USD') },
      }),
    ).toContain(
      "The line's change proposals for a canary and its canaries reached their monthly canary ceiling: 45.00 USD committed of 40.00 USD",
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
        warning: {
          kind: 'replay-off-live',
          shortfalls: ['success'],
          success: 19 / 62,
          discordance: 0.2,
          runs: 62,
          pairedTasks: 25,
          minSuccess: 0.7,
          maxDiscordance: 0.2,
        },
      }),
    ).toBe(
      'Replays of the live config do not track how people accepted its runs live, so Spotlight cannot trust replay scores at this station. People accepted every task of the replay set live, but replays of the live config succeeded in 31% of 62 runs; Spotlight needs at least 70%. Two replays of the same task disagreed on 20% of 25 tasks, within the 20% Spotlight allows. Please fix what makes replays fail where live runs passed, then start a calibration again.',
    );
  });

  it('leads with the A/A disagreement and asks to fix it when only that fell short (DOP-50)', () => {
    expect(
      stationChangeRefusalReason('replay-off-live', NEXT_MONTH, {
        warning: {
          kind: 'replay-off-live',
          shortfalls: ['discordance'],
          success: 0.75,
          discordance: 0.5,
          runs: 20,
          pairedTasks: 10,
          minSuccess: 0.7,
          maxDiscordance: 0.2,
        },
      }),
    ).toBe(
      'Replays of the live config do not track how people accepted its runs live, so Spotlight cannot trust replay scores at this station. Two replays of the same task disagreed on 50% of 10 tasks; Spotlight allows at most 20%. Replays of the live config succeeded in 75% of 20 runs, enough against the 70% Spotlight needs. Please make two replays of the same task end alike: the judge and the check of the station must give the same result for the same work, then start a calibration again.',
    );
  });

  it('asks to fix both when success and the A/A disagreement fell short (DOP-50)', () => {
    expect(
      stationChangeRefusalReason('replay-off-live', NEXT_MONTH, {
        warning: {
          kind: 'replay-off-live',
          shortfalls: ['success', 'discordance'],
          success: 0.5,
          discordance: 0.5,
          runs: 20,
          pairedTasks: 10,
          minSuccess: 0.7,
          maxDiscordance: 0.2,
        },
      }),
    ).toContain(
      'Please fix what makes replays fail where live runs passed, and make two replays of the same task end alike',
    );
  });

  it('says how many tasks were replayed twice, or that the set is too small, when replay is uncalibrated', () => {
    const warning = {
      kind: 'replay-uncalibrated' as const,
      pairedTasks: 6,
      minTasks: 10,
      tasks: 30,
      uncorrectedTasks: 30,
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

  it('asks for tasks accepted without a correction when too few were to read success on (DOP-56)', () => {
    const warning = {
      kind: 'replay-uncalibrated' as const,
      pairedTasks: 0,
      minTasks: 10,
      tasks: 17,
      uncorrectedTasks: 6,
      measured: false,
    };

    expect(
      stationChangeRefusalReason('replay-uncalibrated', NEXT_MONTH, {
        warning,
      }),
    ).toBe(
      "Spotlight cannot tell whether replays of the live config succeed where live runs did: the replay set of the station has 17 tasks, but people accepted only 6 of them as the station's first run left the work; the others were corrected first or came back to the station for another round, which a replay cannot see, and Spotlight reads replay success on at least 10 accepted that way. Please let more tasks be accepted at this station on their first run, without a correction; once enough are, the next search calibrates the station by itself.",
    );
    expect(
      stationChangeRefusalReason('replay-uncalibrated', NEXT_MONTH, {
        warning: { ...warning, pairedTasks: 17, measured: true },
      }),
    ).toContain(
      'without a correction; then start a calibration of the station.',
    );
  });

  it('asks for accepted tasks, not a calibration, while the replay set is too small (DOP-29)', () => {
    const warning = {
      kind: 'replay-uncalibrated' as const,
      pairedTasks: 0,
      minTasks: 10,
      tasks: 7,
      uncorrectedTasks: 7,
      measured: false,
    };

    expect(
      stationChangeRefusalReason('replay-uncalibrated', NEXT_MONTH, {
        warning,
      }),
    ).toBe(
      'Spotlight cannot tell whether replays of the live config track how people accepted its runs live: too few tasks were replayed twice. The replay set has 7 tasks; Spotlight needs at least 10 replayed twice. Let 3 more tasks be accepted at this station. Once the replay set has 10, the next search calibrates the station by itself.',
    );
    expect(
      stationChangeRefusalReason('replay-uncalibrated', NEXT_MONTH, {
        warning: { ...warning, pairedTasks: 7, measured: true },
      }),
    ).toContain(
      'Let 3 more tasks be accepted at this station, then start a calibration of the station: the last one replayed 7 tasks twice.',
    );
  });

  it('says how many tasks the set has and how many more must be accepted when it is too small to split', () => {
    expect(
      stationChangeRefusalReason('set-too-small', NEXT_MONTH, {
        setTasks: { tasks: 3, outsidePattern: false },
      }),
    ).toBe(
      'The replay set of the station has 3 tasks to measure a change on; Spotlight needs at least 5. Let 2 more tasks be accepted at this station. Once the set has 5, searches can start again.',
    );
    expect(
      stationChangeRefusalReason('set-too-small', NEXT_MONTH, {
        setTasks: { tasks: 4, outsidePattern: true },
      }),
    ).toContain(
      'The replay set of the station has 4 tasks outside the pattern’s own to measure a change on;',
    );
    expect(stationChangeRefusalReason('set-too-small', NEXT_MONTH)).toBe(
      'The replay set of the station has too few tasks to measure a change. Spotlight needs at least 5. Please let more tasks be accepted at this station.',
    );
  });
});
