import type { JudgeDraftFacts } from '@replays/application/rendering/judge-draft.text';
import { notSearchableText } from '@replays/application/rendering/not-searchable.text';
import { calibrationRetryOf } from '@replays/domain/services/calibration-stop';
import { ConfigPullRequestReason } from '@replays/domain/value-objects/config-pull-request-reason.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';

const OFF_LIVE = {
  kind: 'replay-off-live',
  shortfalls: ['discordance'],
  success: 0.75,
  discordance: 0.5,
  runs: 20,
  succeeded: 15,
  pairedTasks: 10,
  sentBackRuns: 10,
  sentBackSucceeded: 2,
  sentBackMeasure: 'replays',
  uncorrectedTasks: 10,
  sentBackTasks: 5,
  sidesRead: ['accepted', 'sent-back'],
  missedClaims: [],
  referenceMisses: 0,
  minSuccess: 0.7,
  maxSentBackSuccess: 0.3,
  maxDiscordance: 0.2,
  minSideTasks: 5,
} as const;

describe('what the station page says about a station it can’t search (DOP-1)', () => {
  it('names the reason as a title and what to do as its detail', () => {
    expect(notSearchableText({ kind: 'no-replay-check' })).toEqual({
      kind: 'no-replay-check',
      reason: 'The line has no replay_check block.',
      todo: 'A calibration replays the station under the ceiling of this block. Please add a replay_check block to the line.',
      blocking: true,
      severity: 'warning',
      retryCeiling: null,
      draft: null,
      pendingJudgings: 0,
    });
  });

  it('names which recent runs were left out and why, not a request to accept accepted work (R10-2)', () => {
    const asked = {
      unreplayableReason: 'asked-a-person',
      reason: 'It went on with a person’s answer, which a replay cannot give.',
      runs: 8,
    } as const;

    expect(
      notSearchableText({
        kind: 'no-runs-to-replay',
        recentRuns: 8,
        leftOut: [asked],
      }),
    ).toMatchObject({
      reason: 'The station has no runs Spotlight can replay.',
      todo: '8 of 8 runs: it went on with a person’s answer, which a replay cannot give.',
      blocking: true,
      severity: 'warning',
    });
    expect(
      notSearchableText({
        kind: 'no-runs-to-replay',
        recentRuns: 10,
        leftOut: [
          asked,
          {
            unreplayableReason: 'task-gone',
            reason: 'Its task was deleted',
            runs: 1,
          },
        ],
      }).todo,
    ).toBe(
      '8 of 10 runs: it went on with a person’s answer, which a replay cannot give. 1 run: its task was deleted. Please accept work done at this station.',
    );
    expect(
      notSearchableText({
        kind: 'no-runs-to-replay',
        recentRuns: 3,
        leftOut: [],
      }),
    ).toMatchObject({
      reason: 'The station has no accepted runs to replay.',
      todo: 'Searches replay only the tasks that people accepted. Please accept work done at this station.',
      blocking: true,
      severity: 'info',
    });
  });

  it('tells a missing judge apart: a search still runs, on the accepted change alone', () => {
    expect(notSearchableText({ kind: 'no-judge' })).toMatchObject({
      blocking: false,
      reason: 'The station has no judge.',
    });
  });

  it('asks for more accepted tasks when the set is too small, and for a calibration when too few were replayed twice', () => {
    expect(
      notSearchableText({
        kind: 'replay-uncalibrated',
        pairedTasks: 0,
        minTasks: 10,
        tasks: 6,
        uncorrectedTasks: 6,
        sentBackTasks: 0,
        minSideTasks: 5,
        measured: false,
      }),
    ).toMatchObject({
      reason:
        'The replay set has too few merged or accepted tasks to calibrate.',
      todo: '6 of 10 tasks needed. Please merge or accept 4 more tasks at this station, and the next search calibrates it.',
    });
    expect(
      notSearchableText({
        kind: 'replay-uncalibrated',
        pairedTasks: 4,
        minTasks: 10,
        tasks: 24,
        uncorrectedTasks: 24,
        sentBackTasks: 0,
        minSideTasks: 5,
        measured: true,
      }),
    ).toMatchObject({
      reason: 'Too few tasks were replayed twice to calibrate.',
      todo: 'Tasks replayed twice: 4 of 10 needed. Please start a calibration of the station, or raise the ceiling of the line’s replay_check block.',
    });
  });

  it('offers a calibration sized to the station when the last one stopped at its ceiling, not a block the line never wrote (R11-P3-15)', () => {
    const tooFew = {
      kind: 'replay-uncalibrated',
      pairedTasks: 7,
      minTasks: 10,
      tasks: 28,
      uncorrectedTasks: 22,
      sentBackTasks: 6,
      minSideTasks: 5,
      measured: true,
    } as const;
    const retry = calibrationRetryOf(
      { kind: 'ceiling', ceiling: Money.of(9.26144, 'USD') },
      Money.ceiling(22, 'USD'),
      Money.ceiling(22, 'USD'),
    );

    expect(notSearchableText(tooFew, retry)).toMatchObject({
      reason:
        'The calibration stopped at its $9.26 limit before it read enough tasks.',
      todo: 'Please calibrate again for about $22.00.',
      retryCeiling: Money.ceiling(22, 'USD'),
    });
    expect(notSearchableText(tooFew).retryCeiling).toBeNull();
    expect(
      notSearchableText({ ...tooFew, pairedTasks: 10 }, retry).retryCeiling,
    ).toBeNull();
  });

  it('asks for a raised replay_check ceiling, not a retry that would stop at the same one, when the line wrote it (R11-P3-15)', () => {
    const missing = {
      kind: 'replay-uncalibrated',
      pairedTasks: 0,
      minTasks: 10,
      tasks: 28,
      uncorrectedTasks: 22,
      sentBackTasks: 6,
      minSideTasks: 5,
      measured: false,
    } as const;

    expect(
      notSearchableText(
        missing,
        calibrationRetryOf(
          { kind: 'ceiling', ceiling: Money.ceiling(11, 'USD') },
          Money.ceiling(18, 'USD'),
          Money.ceiling(11, 'USD'),
        ),
      ),
    ).toMatchObject({
      todo: 'Please raise the replay_check ceiling to about $18.00.',
      retryCeiling: null,
    });
  });

  // r11-a Code Review (R11-P3-16): planned at $0.08 a run, its runs cost $0.22.
  it('says what runs cost against the plan, and what calibrating needs, when a calibration stopped for its price (R11-P3-16)', () => {
    const missing = {
      kind: 'replay-uncalibrated',
      pairedTasks: 0,
      minTasks: 10,
      tasks: 30,
      uncorrectedTasks: 4,
      sentBackTasks: 11,
      minSideTasks: 5,
      measured: false,
    } as const;

    expect(
      notSearchableText(
        missing,
        calibrationRetryOf(
          {
            kind: 'mispriced',
            measured: Money.of(0.22, 'USD'),
            planned: Money.of(0.076, 'USD'),
          },
          Money.ceiling(18, 'USD'),
          Money.ceiling(18, 'USD'),
        ),
      ),
    ).toMatchObject({
      reason: 'Runs cost $0.22, not $0.08; calibrating needs $18.00.',
      todo: 'Please calibrate again for about $18.00.',
      retryCeiling: Money.ceiling(18, 'USD'),
    });
  });

  it('says a handover station with too few tasks also needs runs people sent back (R10-17)', () => {
    expect(
      notSearchableText({
        kind: 'replay-uncalibrated',
        pairedTasks: 0,
        minTasks: 10,
        tasks: 6,
        uncorrectedTasks: 6,
        sentBackTasks: 0,
        minSideTasks: 5,
        measured: false,
        question: 'handover',
      }).todo,
    ).toBe(
      '6 of 10 tasks needed. Calibration needs 5 runs people sent back; this station has 0. Please merge or accept 4 more tasks at this station, and the next search calibrates it.',
    );
  });

  it('asks a station judged on the handover question for runs people sent back, in one short sentence (R10)', () => {
    expect(
      notSearchableText({
        kind: 'replay-uncalibrated',
        pairedTasks: 9,
        minTasks: 10,
        tasks: 24,
        uncorrectedTasks: 24,
        sentBackTasks: 0,
        minSideTasks: 5,
        measured: true,
        question: 'handover',
      }),
    ).toMatchObject({
      reason: 'Calibrating this station needs runs people sent back.',
      todo: 'Sent back: 0 of 5 needed. Please send back first runs the station gets wrong.',
    });
  });

  it('says why runs it read are not on the sent-back side when it asks for more (R11-P3-49)', () => {
    expect(
      notSearchableText({
        kind: 'replay-uncalibrated',
        pairedTasks: 16,
        minTasks: 10,
        tasks: 24,
        uncorrectedTasks: 22,
        sentBackTasks: 2,
        minSideTasks: 5,
        measured: true,
        question: 'handover',
        conflictOnlyRuns: 2,
        unattributedRuns: 1,
      }).todo,
    ).toBe(
      'Sent back: 2 of 5 needed. Please send back first runs the station gets wrong. 2 runs were sent back only for a conflict with the base, which no replay meets, so the reading leaves them out. 1 run came back with nothing faulting its own change, so the reading leaves it out.',
    );
  });

  it('asks for first runs people decided when too few were on either side to read (DOP-56, DOP-61)', () => {
    expect(
      notSearchableText({
        kind: 'replay-uncalibrated',
        pairedTasks: 17,
        minTasks: 10,
        minSideTasks: 5,
        tasks: 17,
        uncorrectedTasks: 4,
        sentBackTasks: 4,
        measured: true,
      }),
    ).toMatchObject({
      reason: 'Too few first runs at the station were decided to calibrate.',
      todo: 'The replay set of the station has 17 tasks, but too few of their first runs at the station were decided to read a calibration: people accepted 4 as the first run left the work and sent back or corrected 4; Spotlight reads a side once it has 5 tasks and needs 10 across both. Please let more tasks be decided at this station on their first run, accepted or sent back. Then start a calibration of the station.',
    });
  });

  it('asks for a calibration after the set grows when one already measured too few tasks (DOP-29)', () => {
    expect(
      notSearchableText({
        kind: 'replay-uncalibrated',
        pairedTasks: 3,
        minTasks: 10,
        tasks: 9,
        uncorrectedTasks: 9,
        sentBackTasks: 0,
        minSideTasks: 5,
        measured: true,
      }).todo,
    ).toBe(
      '9 of 10 tasks needed. Please merge or accept 1 more task at this station, then calibrate it.',
    );
  });

  it('asks for no fix by hand while a judge proposal waits on the monthly search ceiling (R11-P3-57)', () => {
    expect(notSearchableText(OFF_LIVE, null, true).todo).toBe(
      'Two replays of a task disagree on 50% of tasks. Maximum: 20%.',
    );
  });

  describe('a judge claim Spotlight already tried and declined (R11-P3-17)', () => {
    const LOOSE_ONLY = {
      ...OFF_LIVE,
      shortfalls: ['sent-back'],
      sentBackRuns: 25,
      sentBackSucceeded: 17,
    } as const;
    const at = new Date('2027-01-09T19:56:00Z');

    it('says the claim was declined, and why, in place of asking for one', () => {
      const { todo } = notSearchableText(LOOSE_ONLY, null, false, null, {
        at,
        claims: [],
        result: {
          kind: 'accepted-worse',
          succeeded: 2,
          runs: 8,
          succeededBefore: 4,
          runsBefore: 8,
        },
      });

      expect(todo).toBe(
        'The judge passes work people sent back (it passed 17 of 25 replays of first runs people sent back; Spotlight allows at most 30%). Spotlight tried a judge claim on 2027-01-09 and declined it: accepted replays succeeded 2 of 8, down from 4 of 8.',
      );
      expect(todo).not.toContain('give the judge a claim');
    });

    it('names what the judge still passed when the accepted side held', () => {
      expect(
        notSearchableText(LOOSE_ONLY, null, false, null, {
          at,
          claims: [],
          result: { kind: 'sent-back-passed', passed: 9, runs: 17 },
        }).todo,
      ).toContain(
        'Spotlight tried a judge claim on 2027-01-09 and declined it: the judge still passed 9 of 17 sent-back runs.',
      );
    });

    it('keeps asking for the fixes of the other figures', () => {
      expect(
        notSearchableText(
          { ...LOOSE_ONLY, shortfalls: ['sent-back', 'discordance'] },
          null,
          false,
          null,
          { at, claims: [], result: null },
        ).todo,
      ).toBe(
        'The judge passes work people sent back (it passed 17 of 25 replays of first runs people sent back; Spotlight allows at most 30%). Spotlight tried a judge claim on 2027-01-09 and declined it. Two replays of a task disagree on 50% of tasks. Maximum: 20%. Please make two replays of the same task end alike: the judge and the check of the station must give the same result for the same work. Then start a calibration again.',
      );
    });

    it('still asks for a claim while Spotlight has declined none', () => {
      expect(notSearchableText(LOOSE_ONLY).todo).toContain(
        'Please give the judge a claim for what people send work back for, so it fails that work too.',
      );
    });
  });

  it('names only the figures that fell short, and what fixes them (DOP-50)', () => {
    expect(notSearchableText(OFF_LIVE)).toMatchObject({
      reason: 'Replays of the live config don’t track live runs.',
      todo: 'Two replays of a task disagree on 50% of tasks. Maximum: 20%. Please make two replays of the same task end alike: the judge and the check of the station must give the same result for the same work. Then start a calibration again.',
    });
    expect(
      notSearchableText({
        ...OFF_LIVE,
        success: 0.5,
        succeeded: 10,
        shortfalls: ['success'],
      }).todo,
    ).toBe(
      'The judge fails work people accepted (10 of 20 replays of first runs they accepted as they were; Spotlight needs at least 70% to succeed). Please loosen the claims the judge fails on accepted work to what the team accepts, or fix what makes replays fail where live runs passed. Then start a calibration again.',
    );
  });

  it('says a judge stricter than the team fails work people accepted, naming the claims it fails most (DOP-61)', () => {
    expect(
      notSearchableText({
        ...OFF_LIVE,
        shortfalls: ['success', 'discordance'],
        success: 0.4,
        succeeded: 8,
        discordance: 0.3,
        missedClaims: [
          {
            claim: 'Adds tests that fail without it.',
            failed: 14,
            mustHold: false,
          },
          { claim: 'Typecheck and tests pass.', failed: 6, mustHold: false },
        ],
      }).todo,
    ).toBe(
      'The judge fails work people accepted (12 of 20 replays of first runs they accepted as they were; Spotlight needs at least 70% to succeed) — the claims “Adds tests that fail without it.” (failed in 14) and “Typecheck and tests pass.” (failed in 6) may be stricter than the team. Two replays of a task disagree on 30% of tasks. Maximum: 20%. Please loosen the claims the judge fails on accepted work to what the team accepts, or fix what makes replays fail where live runs passed, and make two replays of the same task end alike: the judge and the check of the station must give the same result for the same work. Then start a calibration again.',
    );
  });

  it('names the comparison with the accepted run when it failed work people accepted, before the claims (R10-11)', () => {
    expect(
      notSearchableText({
        ...OFF_LIVE,
        shortfalls: ['success'],
        success: 0.45,
        succeeded: 9,
        referenceMisses: 9,
        missedClaims: [
          { claim: 'The run changed no file.', failed: 3, mustHold: false },
        ],
      }).todo,
    ).toBe(
      'The judge fails work people accepted (11 of 20 replays of first runs they accepted as they were; Spotlight needs at least 70% to succeed) — the comparison with the accepted run failed in 9; the claim “The run changed no file.” (failed in 3) may be stricter than the team. Please loosen the claims the judge fails on accepted work to what the team accepts, or fix what makes replays fail where live runs passed. Then start a calibration again.',
    );
  });

  it('names a must-hold claim the judge fails accepted work on apart from the others (DOP-66)', () => {
    expect(
      notSearchableText({
        ...OFF_LIVE,
        shortfalls: ['success'],
        success: 0.5,
        succeeded: 10,
        missedClaims: [
          { claim: 'Adds a CHANGELOG entry.', failed: 9, mustHold: true },
          { claim: 'Typecheck and tests pass.', failed: 3, mustHold: false },
        ],
      }).todo,
    ).toBe(
      'The judge fails work people accepted (10 of 20 replays of first runs they accepted as they were; Spotlight needs at least 70% to succeed) — the must-hold claim “Adds a CHANGELOG entry.” (failed in 9) fails a run on its own; the claim “Typecheck and tests pass.” (failed in 3) may be stricter than the team. Please loosen the claims the judge fails on accepted work to what the team accepts, or fix what makes replays fail where live runs passed. Then start a calibration again.',
    );
  });

  it('says a judge looser than the team passes work people sent back, and which side it read (DOP-61)', () => {
    expect(
      notSearchableText({
        ...OFF_LIVE,
        shortfalls: ['sent-back'],
        discordance: 0.1,
        runs: 6,
        succeeded: 5,
        uncorrectedTasks: 3,
        sentBackRuns: 54,
        sentBackSucceeded: 30,
        sentBackTasks: 27,
        sidesRead: ['sent-back'],
      }).todo,
    ).toBe(
      'The judge passes work people sent back (it passed 30 of 54 replays of first runs people sent back; Spotlight allows at most 30%). The reading decided on the sent-back side alone: people accepted only 3 tasks as their first run left the work, and a side needs 5. Please give the judge a claim for what people send work back for, so it fails that work too. Then start a calibration again.',
    );
  });

  it('says the sent-back side read the work people sent back as they received it, once the judge judges that work (R11-P3-18)', () => {
    expect(
      notSearchableText({
        ...OFF_LIVE,
        shortfalls: ['sent-back'],
        sentBackRuns: 9,
        sentBackSucceeded: 6,
        sentBackTasks: 9,
        sentBackMeasure: 'own-work',
        sidesRead: ['sent-back'],
      }).todo,
    ).toContain(
      'The judge passes work people sent back (it passed 6 of 9 runs people sent back, as they received them; Spotlight allows at most 30%).',
    );
  });

  it('says how often the judge agreed with itself and its least stable claims, as the schedule does, and blocks the search (DOP-75)', () => {
    expect(
      notSearchableText({
        kind: 'judge-unstable',
        agreement: 23 / 30,
        compared: 30,
        claimFlips: [{ claim: 'The note names the real files.', flipped: 4 }],
      }),
    ).toEqual({
      kind: 'judge-unstable',
      reason:
        'The judge of the station does not give the same verdict twice for the same run.',
      todo: 'Calibration judged 30 runs twice, and the two verdicts agreed for 23 of them (77%). Spotlight needs at least 80%. The claims whose result changed most between the two verdicts: “The note names the real files.” in 4 runs. Please make the claims of the judge more exact.',
      blocking: true,
      severity: 'warning',
      retryCeiling: null,
      draft: null,
      pendingJudgings: 0,
    });
  });

  it('asks for no change of the claims while second verdicts of the judge are still to come', () => {
    expect(
      notSearchableText({
        kind: 'judge-unstable',
        agreement: 0.4,
        compared: 5,
        pending: 7,
        claimFlips: [],
      }),
    ).toEqual({
      kind: 'judge-unstable',
      reason:
        'So far, the judge of the station gives different verdicts for the same run too often.',
      todo: 'Calibration has judged 5 runs twice so far, and the two verdicts agreed for 2 of them (40%). 7 second verdicts are still to come. Spotlight needs at least 80%. Please leave the claims of the judge as they are for now: once all second verdicts are in, the station page says whether the claims need to be more exact.',
      blocking: true,
      severity: 'warning',
      retryCeiling: null,
      draft: null,
      pendingJudgings: 7,
    });
  });

  it('gives the figures of the other gates the schedule skips for', () => {
    expect(
      notSearchableText({
        kind: 'noisy',
        discordantTasks: 6,
        pairedTasks: 20,
        maxDiscordance: 0.2,
      }).todo,
    ).toMatch(
      /^Two replays of the same task disagreed on 30% of 20 tasks; Spotlight allows at most 20%\. Please make/,
    );
    expect(
      notSearchableText({ kind: 'flaky-checks', flaky: 2, rechecked: 20 }).todo,
    ).toBe(
      'Calibration checked 20 runs twice, and the check gave a different result for 2 of them. Please fix the check of the station.',
    );
    expect(
      notSearchableText({
        kind: 'no-headroom',
        gain: 0.02,
        low: -0.05,
        high: 0.09,
        answered: 12,
      }),
    ).toMatchObject({ blocking: true });
  });

  it('says a new live config waits for its own live runs, which clear by themselves (R10-34)', () => {
    expect(
      notSearchableText({ kind: 'awaiting-live-runs', runs: 1, needed: 3 }),
    ).toEqual({
      kind: 'awaiting-live-runs',
      reason: 'The live config is new and has too few live runs yet.',
      todo: 'The next search calibrates the station once 3 live runs end (1 so far).',
      blocking: true,
      severity: 'info',
      retryCeiling: null,
      draft: null,
      pendingJudgings: 0,
    });
  });

  it('writes no prefix in any text', () => {
    const texts = [
      notSearchableText({ kind: 'searches-off' }),
      notSearchableText({ kind: 'no-judge' }),
      notSearchableText({ kind: 'no-replay-check' }),
      notSearchableText({
        kind: 'no-runs-to-replay',
        recentRuns: 1,
        leftOut: [],
      }),
      notSearchableText(OFF_LIVE),
    ].flatMap((each) => [each.reason, each.todo]);

    for (const text of texts) {
      expect(text).not.toMatch(/—|Not searchable|Searches tell less apart/);
    }
  });
});

describe('a station refused because the judge passed every sent-back task it saw (gate c, R11)', () => {
  it('says so in one sentence, without the one-sided reading', () => {
    expect(
      notSearchableText({
        ...OFF_LIVE,
        shortfalls: ['sent-back'],
        discordance: 0,
        runs: 86,
        succeeded: 86,
        success: 1,
        pairedTasks: 43,
        uncorrectedTasks: 43,
        sentBackRuns: 2,
        sentBackSucceeded: 2,
        sentBackTasks: 2,
        sentBackMeasure: 'own-work',
        sidesRead: ['accepted'],
      }),
    ).toMatchObject({
      kind: 'replay-off-live',
      reason: 'The judge passed every sent-back task it saw.',
      todo: 'The judge passed every sent-back task it saw (2 of 2 runs people sent back, as they received them). Please give the judge a claim for what people send work back for, so it fails that work too. Then start a calibration again.',
      blocking: true,
    });
  });
});

describe('what Spotlight drafts for a person to take instead of a judge search (R11-P2-93, R11-P2-97)', () => {
  const SPEC = {
    id: 'pat_spec',
    key: 'api-spec-not-updated',
    summary:
      'The agent skipped updating the hand-written API spec file (openapi.yaml).',
    surfaced: true,
    corrections: [],
  };
  const CLAIM =
    'The change updates the hand-written API spec file (openapi.yaml).';
  const LOOSE = {
    ...OFF_LIVE,
    shortfalls: ['sent-back'],
    discordance: 0.1,
    sentBackRuns: 27,
    sentBackSucceeded: 15,
    sentBackTasks: 27,
    sentBackMeasure: 'own-work',
  } as const;
  const STRICT = {
    ...OFF_LIVE,
    shortfalls: ['success'],
    discordance: 0.1,
    success: 0.4,
    succeeded: 8,
    missedClaims: [
      {
        claim: 'The note says how the team will know when it fails.',
        failed: 12,
        mustHold: false,
      },
    ],
  } as const;
  const passed = [RunId.of('run_1'), RunId.of('run_2'), RunId.of('run_3')];
  const titles = new Map([
    ['run_1', 'Add the orders endpoint'],
    ['run_2', 'Rename the user field'],
  ]);

  const BY_HAND =
    'Please give the judge a claim for what people send work back for, so it fails that work too. Then start a calibration again.';
  const loose = (
    over: Partial<JudgeDraftFacts> = {},
    claim: string | null = CLAIM,
  ): JudgeDraftFacts => ({
    draft: {
      sentBack: { passed, theme: SPEC, corrected: 2, claim },
      accepted: null,
    },
    titles,
    proposable: claim !== null,
    pullRequest: null,
    ...over,
  });
  const strict = (over: Partial<JudgeDraftFacts> = {}): JudgeDraftFacts => ({
    draft: {
      sentBack: null,
      accepted: {
        claim: 'The note says how the team will know when it fails.',
        rewrite:
          'The note says how the team will know when it fails, where the task asks for it.',
        failed: [RunId.of('run_a'), RunId.of('run_b'), RunId.of('run_c')],
        reasons: ['The task fixes a typo, so there is nothing to monitor.'],
      },
    },
    titles: new Map(),
    proposable: true,
    pullRequest: null,
    ...over,
  });

  it('names what people sent the passed runs back for, and proposes the claim instead of asking for one', () => {
    const said = notSearchableText(LOOSE, null, false, loose());

    expect(said.todo).toBe(
      `The judge passes work people sent back (it passed 15 of 27 runs people sent back, as they received them; Spotlight allows at most 30%). People sent back 2 of these 3 runs for “${SPEC.summary}”. Propose the must-hold claim “${CLAIM}” to fail them.`,
    );
    expect(said.draft).toEqual({
      sentBack: {
        runs: [
          { runId: 'run_1', title: 'Add the orders endpoint' },
          { runId: 'run_2', title: 'Rename the user field' },
          { runId: 'run_3', title: null },
        ],
        pattern: {
          id: 'pat_spec',
          key: 'api-spec-not-updated',
          summary: SPEC.summary,
        },
        claim: CLAIM,
      },
      accepted: null,
      proposable: true,
      proposed: null,
    });
  });

  it('does not propose a drafted claim Spotlight already tried and declined (R11-P3-17)', () => {
    const at = new Date('2027-01-09T19:56:00Z');
    const said = notSearchableText(LOOSE, null, false, loose(), {
      at,
      claims: [CLAIM],
      result: null,
    });

    expect(said.todo).toBe(
      `The judge passes work people sent back (it passed 15 of 27 runs people sent back, as they received them; Spotlight allows at most 30%). Spotlight tried a judge claim on 2027-01-09 and declined it. People sent back 2 of these 3 runs for “${SPEC.summary}”.`,
    );
    expect(
      notSearchableText(LOOSE, null, false, loose(), {
        at,
        claims: ['Another claim.'],
        result: null,
      }).todo,
    ).toContain(`Propose the must-hold claim “${CLAIM}” to fail them.`);
  });

  it('keeps the fix by hand when no claim could be drafted, and still names the runs', () => {
    const said = notSearchableText(LOOSE, null, false, loose({}, null));

    expect(said.todo).toContain(BY_HAND);
    expect(said.todo).not.toContain('Propose');
    expect(said.draft?.sentBack?.runs).toHaveLength(3);
    expect(said.draft?.proposable).toBe(false);
  });

  it('offers to limit the claim first, before a proposal that waits on the month', () => {
    const said = notSearchableText(STRICT, null, true, strict());

    expect(said.todo).toBe(
      'The judge fails work people accepted (12 of 20 replays of first runs they accepted as they were; Spotlight needs at least 70% to succeed) — the claim “The note says how the team will know when it fails.” (failed in 12) may be stricter than the team. Propose limiting it to where the task asks for it.',
    );
    expect(said.draft).toMatchObject({
      accepted: {
        runs: [
          { runId: 'run_a', title: null },
          { runId: 'run_b', title: null },
          { runId: 'run_c', title: null },
        ],
      },
      proposable: true,
      proposed: null,
    });
  });

  it('drops the proposal once a person took it, while its pull request is open or merged', () => {
    for (const state of ['opening', 'opened', 'merged'] as const) {
      const said = notSearchableText(
        LOOSE,
        null,
        false,
        loose({
          proposable: false,
          pullRequest: {
            url: 'https://github.com/acme/lines/pull/7',
            state,
            reason: null,
          },
        }),
      );

      expect(said.todo).not.toContain('Propose');
      expect(said.todo).not.toContain(BY_HAND);
      expect(said.draft?.proposed).toEqual({
        url: 'https://github.com/acme/lines/pull/7',
        state,
        reason: null,
      });
    }
  });

  it('gives back the fix by hand once its pull request closed', () => {
    const said = notSearchableText(
      LOOSE,
      null,
      false,
      loose({
        proposable: false,
        pullRequest: { url: null, state: 'closed', reason: null },
      }),
    );

    expect(said.todo).not.toContain('Propose');
    expect(said.todo).toContain(BY_HAND);
  });

  it('says why its pull request is blocked or failed, and offers a failed one again', () => {
    const blocked = notSearchableText(
      STRICT,
      null,
      false,
      strict({
        proposable: false,
        pullRequest: {
          url: null,
          state: 'blocked',
          reason: ConfigPullRequestReason.of({
            code: 'file-unwritable',
            message:
              'The GitHub App cannot write to acme/lines. Please grant it.',
          }),
        },
      }),
    );
    const failed = notSearchableText(
      STRICT,
      null,
      false,
      strict({
        pullRequest: {
          url: null,
          state: 'failed',
          reason: ConfigPullRequestReason.of({
            code: 'github-error',
            message: 'raw 500',
          }),
        },
      }),
    );

    expect(blocked.draft?.proposed?.reason).toBe(
      'Spotlight cannot open the pull request yet: The GitHub App cannot write to acme/lines.',
    );
    expect(blocked.todo).not.toContain('Propose');
    expect(failed.draft?.proposed?.reason).toBe(
      'Spotlight could not open the pull request.',
    );
    expect(failed.todo).toContain('Propose limiting it');
  });

  it('drops the proposal and keeps the fix by hand while another config pull request is open', () => {
    const said = notSearchableText(
      LOOSE,
      null,
      false,
      loose({ proposable: false }),
    );

    expect(said.todo).not.toContain('Propose');
    expect(said.todo).toContain(BY_HAND);
    expect(said.todo).toContain('People sent back 2 of these 3 runs');
  });
});
