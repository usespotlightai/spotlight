import {
  type PickedResult,
  type RequestedResult,
  type SearchSummary,
  SearchResultWording,
} from '@replays/application/rendering/search-result-notice';
import type { CalibrationLack } from '@replays/domain/services/calibration-lack';
import {
  catastropheBoundOf,
  controlSizingOf,
} from '@replays/domain/services/catastrophe-bound';
import { signTestOf } from '@replays/domain/services/sign-test';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { describe, expect, it } from 'vitest';

const TWO_A_SIDE = { candidate: 2, seed: 2 };

const PICKED: PickedResult = {
  objective: 'success',
  stationName: 'Build',
  candidateName: 'shorter-prompt',
  changes: ['prompt'],
  heldOutGain: 0.12,
  costPerRun: 0.4,
  liveCostPerRun: 0.8,
  currency: 'USD',
  flags: [],
  proof: null,
  forCanary: null,
  controlUntold: false,
};

const REQUESTED: RequestedResult = {
  objective: 'success',
  candidateName: 'asked',
  replayed: 'finished',
  heldOutGain: null,
  searchedGain: 0.25,
  searched: { successRate: 0.5, tasks: 6, tasksScored: 6 },
  spent: { spent: 0.8, share: 1 },
  costPerRun: null,
  liveCostPerRun: null,
  currency: 'USD',
  compared: 6,
};

const SUMMARY: SearchSummary = {
  currency: 'USD',
  ceiling: 10,
  spent: 9.2,
  stopReason: 'iterations-spent',
  candidateFinished: true,
  inconclusiveOn: null,
  live: {
    replayed: 'finished',
    calibrates: false,
    tasks: 6,
    repeats: 1,
    searched: { successRate: 0.25, tasks: 6, tasksScored: 6 },
    spent: { spent: 2, share: 2.5 },
  },
  checks: { ran: 10, skipped: [] },
  flagged: [],
  proofs: [],
};

const PROOF = {
  candidateId: CandidateId.of('fix'),
  pattern: {
    ...signTestOf({ wins: 4, losses: 0, ties: 2 }, 1),
    searchedDrop: 1,
    heldOutDrop: 0.6,
    fitted: false,
  },
  control: catastropheBoundOf(
    Array.from({ length: 8 }, () => ({ candidate: 1, baseline: 1 })),
    controlSizingOf(0.107, 0.25, TWO_A_SIDE),
  ),
};

describe('SearchResultWording', () => {
  it('gives the gate statistics of a pattern candidate it opened a pull request for, and of each tested candidate when it declined', () => {
    expect(
      SearchResultWording.opened({
        ...PICKED,
        objective: 'pattern',
        proof: PROOF,
      }).points.slice(1, 4),
    ).toEqual([
      'Held-out gain: +12 points. It showed the pattern on significantly fewer of its held-out tasks than the live config',
      'Gate (a), the pattern on the held-out tasks: 4 wins, 0 losses, 2 ties; one-sided sign test p = 0.063 against α = 0.05: not passed.',
      'Gate (b), success on 8 control tasks: loss 0.00, 95% upper bound 0.15 (margin 0.25, needs 7 tasks at an A/A discordance of 0.11): held.',
    ]);
    expect(
      SearchResultWording.opened({
        ...PICKED,
        objective: 'pattern',
        proof: PROOF,
      }).points[4],
    ).toBe(
      'After the merge, Spotlight watches live runs to confirm the fix. Narrow patterns can take up to 28 days to confirm, because the check counts every run at the station; the gate already proved it on the affected tasks before the merge.',
    );
    expect(
      SearchResultWording.declined('Build', 'pattern-not-proven', [], {
        ...SUMMARY,
        proofs: [{ name: 'fix', proof: PROOF }],
      }).points.slice(0, 2),
    ).toEqual([
      'No candidate showed the pattern on significantly fewer of its held-out tasks than the live config, by a sign test corrected for the candidates the search tested.',
      'Candidate fix: Gate (a), the pattern on the held-out tasks: 4 wins, 0 losses, 2 ties; one-sided sign test p = 0.063 against α = 0.05: not passed. Gate (b), success on 8 control tasks: loss 0.00, 95% upper bound 0.15 (margin 0.25, needs 7 tasks at an A/A discordance of 0.11): held.',
    ]);
  });

  it('tells the held-out gain of a candidate a success search picked', () => {
    expect(SearchResultWording.opened(PICKED)).toEqual({
      headline: 'Spotlight opened a config pull request for the Build station',
      points: [
        'Candidate shorter-prompt changes prompt.',
        'Held-out gain: +12 points',
      ],
    });
  });

  it('says how a change proposed for a canary goes on, as its pull request’s canary route says (DOP-16)', () => {
    const second = (forCanary: PickedResult['forCanary']) =>
      SearchResultWording.opened({ ...PICKED, objective: 'pattern', forCanary })
        .points[1];

    expect(second({ kind: 'canary', days: 9 })).toBe(
      'No replay can prove a fix for the pattern, so it goes to a canary on a share of the station’s live tasks.',
    );
    expect(
      second({ kind: 'unused-removal', days: 60, onPass: 'suggest' }),
    ).toContain('so Spotlight recommends merging it');
    expect(
      second({ kind: 'unused-removal', days: 60, onPass: 'merge' }),
    ).toContain('so Spotlight merges it');
    expect(second({ kind: 'person', because: 'undecidable', days: null })).toBe(
      'No replay can prove a fix for the pattern, and no canary runs at this station, so judge the change yourself.',
    );
  });

  it('says that no canary runs beside a commit that Spotlight did not write, whatever else would decide', () => {
    for (const over of [
      {},
      { replaysUntrusted: true },
      { controlUntold: true },
    ]) {
      expect(
        SearchResultWording.opened({
          ...PICKED,
          objective: 'pattern',
          forCanary: { kind: 'person', because: 'other-commit', days: 9 },
          ...over,
        }).points[1],
      ).toBe(
        'The latest commit of its pull request is not the one Spotlight wrote, so no canary runs. Judge the change yourself.',
      );
    }
  });

  it('says in one sentence that replays here can’t be trusted, so a low-risk change tries on live work (R11-P2-61)', () => {
    const second = (forCanary: PickedResult['forCanary']) =>
      SearchResultWording.opened({
        ...PICKED,
        objective: 'pattern',
        forCanary,
        replaysUntrusted: true,
      }).points[1];

    expect(second({ kind: 'canary', days: 9 })).toBe(
      'Replays here can’t be trusted, so Spotlight tries this low-risk change on a small share of live work.',
    );
    expect(second({ kind: 'person', because: 'undecidable', days: 90 })).toBe(
      'Replays here can’t be trusted, and no canary can decide this change here, so judge it yourself.',
    );
  });

  it('says in one sentence that too few held-out tasks could tell, and where the change goes instead (R10-31)', () => {
    const untold = {
      candidateId: CandidateId.of('fix'),
      pattern: null,
      control: catastropheBoundOf(
        [{ candidate: 1, baseline: 1 }],
        controlSizingOf(0.107, 0.25, TWO_A_SIDE),
      ),
    };
    const second = (forCanary: PickedResult['forCanary']) =>
      SearchResultWording.opened({
        ...PICKED,
        proof: untold,
        forCanary,
        controlUntold: true,
      }).points[1];

    expect(second({ kind: 'canary', days: 9 })).toBe(
      'Not enough held-out tasks to tell whether it lowers success, so it goes to a canary on a share of the station’s live tasks.',
    );
    expect(second({ kind: 'person', because: 'canary-off', days: null })).toBe(
      'Not enough held-out tasks to tell whether it lowers success, and no canary can decide it here, so judge the change yourself.',
    );
    // A pattern only a canary proves keeps its own reason, though its control is underpowered too.
    expect(
      SearchResultWording.opened({
        ...PICKED,
        proof: untold,
        forCanary: { kind: 'canary', days: 9 },
      }).points[1],
    ).toBe(
      'No replay can prove a fix for the pattern, so it goes to a canary on a share of the station’s live tasks.',
    );
  });

  it('tells the cost per run against the live config for a candidate a cost search picked', () => {
    expect(
      SearchResultWording.opened({ ...PICKED, objective: 'cost' }).points,
    ).toEqual([
      'Candidate shorter-prompt changes prompt.',
      'Cost per run: 0.40 USD, against 0.80 USD for the live config',
    ]);
    expect(
      SearchResultWording.opened({
        ...PICKED,
        objective: 'cost',
        liveCostPerRun: null,
      }).points[1],
    ).toBe('Cost per run: not measured');
  });

  it('tells how the live config and the asked candidate scored on the searched tasks, and that checks ran', () => {
    expect(
      SearchResultWording.declined(
        'Build',
        'no-candidate',
        [REQUESTED],
        SUMMARY,
      ).points,
    ).toEqual([
      'No candidate did better than the live config on the searched tasks.',
      'Live config: 25% success on 6 searched tasks.',
      'Candidate asked: 50% success on 6 searched tasks. It did not beat the live config there. Searched gain: +25 points',
      'Checks ran in 10 replayed runs.',
    ]);
  });

  it('says the cost is not known, not that no candidate did better, when too few tasks had a price', () => {
    const { points } = SearchResultWording.declined(
      'Build',
      'cost-unmeasured',
      [{ ...REQUESTED, objective: 'cost' }],
      SUMMARY,
    );

    expect(points).toEqual([
      'Too few searched tasks had a known price for both a candidate and the live config, so it is not known whether a candidate costs less.',
      'Live config: 25% success on 6 searched tasks.',
      'Candidate asked: 50% success on 6 searched tasks. Too few searched tasks had a known price for both it and the live config to compare their cost. Searched gain: +25 points',
      'Checks ran in 10 replayed runs.',
    ]);
  });

  it("says when the line's search month sized the search down from the plan its policy asks for (R11-P3-31)", () => {
    expect(
      SearchResultWording.declined('Build', 'no-candidate', [], {
        ...SUMMARY,
        sized: {
          ran: { iterations: 1, perIteration: 1 },
          from: { iterations: 3, perIteration: 2 },
        },
      }).points,
    ).toEqual([
      'No candidate did better than the live config on the searched tasks.',
      'Live config: 25% success on 6 searched tasks.',
      'Checks ran in 10 replayed runs.',
      "To fit the line's search month, it ran 1 iteration of 1 candidate, not the 3 iterations of 2 candidates its policy asks for.",
    ]);
  });

  it('tells why the search ended before the asked candidate finished, and how it did until then', () => {
    expect(
      SearchResultWording.stopped(
        'Build',
        'turned-off',
        [
          {
            ...REQUESTED,
            replayed: 'unfinished',
            searched: { successRate: 1, tasks: 6, tasksScored: 1 },
          },
        ],
        { ...SUMMARY, checks: { ran: 0, skipped: [] } },
      ).points,
    ).toEqual([
      'A person turned off search for the station.',
      'Live config: 25% success on 6 searched tasks.',
      'Spotlight did not finish the replay of asked: the search used all its iterations first. So far: 100% success on 1 of 6 searched tasks.',
    ]);
  });

  it('says that the result of checks was lost, never that they did not run', () => {
    const pointsOf = (skipped: SearchSummary['checks']['skipped']) =>
      SearchResultWording.declined(
        'Build',
        'no-candidate',
        [{ ...REQUESTED, replayed: null }],
        { ...SUMMARY, checks: { ran: 7, skipped } },
      ).points;

    expect(pointsOf([{ skip: 'result-lost', runs: 1 }])).toContain(
      'Spotlight lost the result of the checks in 1 of 8 replayed runs. A run without a check result counts only when the judge fails it.',
    );
    expect(
      pointsOf([
        { skip: 'checkout-failed', runs: 2 },
        { skip: 'result-lost', runs: 1 },
      ]),
    ).toContain(
      'Checks did not run in 2 of 10 replayed runs: the checkout failed. Spotlight lost the result of the checks in 1 of 10 replayed runs. A run without a check result counts only when the judge fails it.',
    );
  });

  it('tells each reason checks did not run, and what the search spent of its ceiling when another iteration did not fit', () => {
    expect(
      SearchResultWording.declined(
        'Build',
        'no-candidate',
        [{ ...REQUESTED, replayed: null }],
        {
          ...SUMMARY,
          stopReason: 'ceiling-reached',
          candidateFinished: false,
          checks: {
            ran: 2,
            skipped: [
              { skip: 'checkout-failed', runs: 6 },
              { skip: 'not-generated', runs: 2 },
            ],
          },
        },
      ).points,
    ).toEqual([
      'No candidate finished its replay of the searched tasks.',
      'Live config: 25% success on 6 searched tasks.',
      'Spotlight did not replay asked: the search reached its ceiling first.',
      'Checks did not run in 8 of 10 replayed runs: the checkout failed in 6, the change was not made in 2. A run without checks counts only when the judge fails it.',
      'The live config replayed 6 tasks. It spent 2.00 USD, and its share of the 10.00 USD search ceiling was 2.50 USD.',
      'The search spent 9.20 USD of its 10.00 USD ceiling, and another iteration did not fit.',
    ]);
  });

  it('calls a candidate compared on fewer tasks than the gate needs inconclusive, never not better', () => {
    expect(
      SearchResultWording.declined(
        'Build',
        'inconclusive',
        [
          {
            ...REQUESTED,
            replayed: 'ceiling-reached',
            compared: 4,
            spent: { spent: 0.58, share: 0.52 },
          },
        ],
        { ...SUMMARY, inconclusiveOn: 4, checks: { ran: 0, skipped: [] } },
      ).points,
    ).toEqual([
      'Inconclusive: compared on 4 tasks (needs 5), so it is not known whether a candidate does better than the live config.',
      'Live config: 25% success on 6 searched tasks.',
      'Candidate asked: inconclusive: compared on 4 tasks (needs 5). It spent 0.58 USD, and its share of the ceiling was 0.52 USD.',
      'The live config replayed 6 tasks. It spent 2.00 USD, and its share of the 10.00 USD search ceiling was 2.50 USD.',
    ]);
  });

  it('tells a pattern its search was inconclusive, apart from one that found no better config', () => {
    expect(
      SearchResultWording.endedWithoutChange({
        kind: 'inconclusive',
        compared: 4,
        stopReason: 'ceiling-reached',
      }),
    ).toBe(
      'Inconclusive: compared on 4 tasks (needs 5), so it is not known whether a candidate does better than the live config.',
    );
    expect(
      SearchResultWording.endedWithoutChange({
        kind: 'inconclusive',
        compared: 3,
        stopReason: 'iterations-spent',
        cutByCeiling: true,
      }),
    ).toBe(
      'Inconclusive: the search ceiling ran out after 3 tasks (needs 5), so raise it to tell.',
    );
    expect(
      SearchResultWording.endedWithoutChange({
        kind: 'declined',
        reason: 'no-held-out-gain',
        stopReason: 'ceiling-reached',
        replayed: true,
      }),
    ).toBe(
      'No candidate did better than the live config on the held-out tasks.',
    );
  });

  it('names what the calibration that stopped a search lacked, with its counts and the step that helps (R10-23)', () => {
    const uncalibrated = (calibrationLack: CalibrationLack | null): string =>
      SearchResultWording.endedWithoutChange({
        kind: 'stopped',
        reason: 'replay-uncalibrated',
        aim: null,
        calibrationLack,
      });

    expect(
      uncalibrated({
        kind: 'sent-back',
        read: 3,
        needed: 5,
        set: null,
        ceilingReached: true,
      }),
    ).toBe(
      'Calibration read 3 sent-back tasks, 5 needed. Raise the ceiling of the line’s replay_check block.',
    );
    // A reading that ended under its ceiling on a set that holds enough blames no ceiling (R11-P2-89).
    expect(
      uncalibrated({ kind: 'sent-back', read: 3, needed: 5, set: null }),
    ).toBe('Calibration read 3 sent-back tasks, 5 needed.');
    expect(
      uncalibrated({
        kind: 'sides',
        accepted: 7,
        sentBack: 0,
        needed: 5,
        set: null,
      }),
    ).toBe('Calibration read 7 accepted tasks but only 0 sent-back.');
    expect(
      uncalibrated({
        kind: 'sent-back',
        read: 3,
        needed: 5,
        set: { lack: 'sent-back', more: 2 },
      }),
    ).toBe(
      'Calibration read 3 sent-back tasks, 5 needed. Send back 2 more first runs the station gets wrong.',
    );
    expect(
      uncalibrated({
        kind: 'paired',
        read: 9,
        needed: 10,
        set: { lack: 'tasks', more: 2 },
      }),
    ).toBe(
      'Calibration replayed 9 tasks twice, 10 needed. Accept 2 more tasks at the station.',
    );
    expect(
      uncalibrated({
        kind: 'sides',
        accepted: 4,
        sentBack: 3,
        needed: 5,
        set: { lack: 'sides' },
      }),
    ).toBe(
      'Calibration read 4 accepted and 3 sent-back tasks, 5 needed on a side. Review more first runs at this station and accept them or send them back.',
    );
    expect(
      uncalibrated({
        kind: 'off-live',
        misses: [{ figure: 'sent-back', count: 5, of: 8, bar: 0.3 }],
      }),
    ).toBe(
      'Replays of sent-back runs succeeded in 5 of 8, at most 30% allowed. Add a claim so the judge catches the issues reviewers send back.',
    );
    expect(
      uncalibrated({
        kind: 'off-live',
        misses: [
          {
            figure: 'sent-back',
            count: 2,
            of: 2,
            bar: 0.3,
            passedEverySeen: true,
          },
        ],
      }),
    ).toBe(
      'The judge passed every sent-back task it saw: 2 of 2 runs. Add a claim so the judge catches the issues reviewers send back.',
    );
    expect(uncalibrated(null)).toMatch(
      /^Replays of the live config did not track/,
    );
  });

  it('says what a pattern search waits for, and why it ended inconclusive when too few new tasks came', () => {
    expect(
      SearchResultWording.waitingForGateTasks(
        4,
        6,
        new Date('2026-12-24T09:00:00.000Z'),
      ),
    ).toBe(
      'Waiting for 4 more failing runs: its candidates are proven on 6 tasks the pattern shows on after they were found, which no proposer saw. It waits until 2026-12-24, and spends nothing meanwhile.',
    );
    expect(
      SearchResultWording.endedWithoutChange({
        kind: 'inconclusive',
        compared: 2,
        stopReason: 'iterations-spent',
        gateShort: { needed: 6, found: 2, days: 21 },
      }),
    ).toBe(
      'Inconclusive: the search waited 21 days for 6 tasks the pattern showed on after its candidates were found, to prove them on tasks no proposer saw, and only 2 came that it could replay. It is not known whether a candidate fixes the pattern.',
    );
  });

  it('names a flagged candidate and leaves it to a person when the pick needed one', () => {
    const flagged = [
      {
        name: 'quiet-errors',
        flags: [
          'It removes the tool `bash`, which the pattern it was asked to fix names.',
        ],
      },
    ];

    expect(
      SearchResultWording.declined('Build', 'needs-a-person', [], {
        ...SUMMARY,
        flagged,
      }).points.slice(0, 2),
    ).toEqual([
      'The best candidate may hide the failure instead of fixing it, so Spotlight leaves it to a person.',
      'Candidate quiet-errors: It removes the tool `bash`, which the pattern it was asked to fix names.',
    ]);
    expect(SearchResultWording.needsAPerson('Build', flagged)).toEqual({
      headline: 'Review the proposed configuration for the Build station',
      points: [
        'Candidate quiet-errors: It removes the tool `bash`, which the pattern it was asked to fix names.',
        expect.stringContaining(
          'make the change to the station config yourself',
        ),
      ],
    });
  });

  it('adds what the checks found to an opened config pull request', () => {
    expect(
      SearchResultWording.opened({ ...PICKED, flags: ['It raises a limit.'] })
        .points,
    ).toEqual([
      'Candidate shorter-prompt changes prompt.',
      'Held-out gain: +12 points',
      'It raises a limit.',
    ]);
  });
});
