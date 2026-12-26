import { JudgeProposal } from '@replays/domain/aggregates/judge-proposal.aggregate';
import { NoHeldJudgeProposalError } from '@replays/domain/exceptions/no-held-judge-proposal.error';
import { figuresOf } from '@replays/domain/services/replay-calibration';
import { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { JudgeProposalId } from '@replays/domain/value-objects/judge-proposal-id.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const AT = new Date('2026-12-05T10:00:00.000Z');

const FIGURES = figuresOf({
  runs: 10,
  succeeded: 9,
  uncorrectedTasks: 5,
  pairedTasks: 10,
  discordantTasks: 0,
  sentBackRuns: 10,
  sentBackSucceeded: 9,
  sentBackTasks: 5,
});

const TOWARD_LIVE = figuresOf({
  runs: 10,
  succeeded: 9,
  uncorrectedTasks: 5,
  pairedTasks: 10,
  discordantTasks: 0,
  sentBackRuns: 10,
  sentBackSucceeded: 1,
  sentBackTasks: 5,
});

const STANDARD = CalibrationStandard.of({});

const THEME = {
  key: 'missing-changelog-entry',
  summary: 'The change was made without adding a CHANGELOG.md entry.',
  corrections: 3,
  tasks: 3,
};

const CHANGELOG = 'The change adds a CHANGELOG.md entry.';

const REBASE = 'The branch is rebased on the latest main before hand-off.';

const TIGHTER =
  'Does the task. It is met only when the work says so in so many words; anything implied, partial or left for the reader to infer does not meet it.';

const started = (
  over: {
    added?: boolean;
    removed?: boolean;
    marked?: boolean;
    hardened?: string[];
    mustHold?: string[];
    rebase?: boolean;
    tightened?: boolean;
  } = {},
  id = 'proposal_1',
) =>
  JudgeProposal.start({
    id: JudgeProposalId.of(id),
    station: {
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      lineId: LineId.of('line_1'),
      stationId: StationId.of('station_1'),
    },
    stationKey: 'implementation',
    setId: ReplaySetId.of('set_1'),
    replayId: ReplayId.of('replay_1'),
    seedCandidateId: CandidateId.of('candidate_1'),
    fingerprint: StationFingerprint.of('a'.repeat(64)),
    rubricVersion: null,
    evidence: 'evidence_1',
    claims: ['Does the task.', 'Adds a test.'],
    passThreshold: 1,
    mustHold: over.mustHold ?? [],
    hardened: (over.hardened ?? []).map((claim) => ({
      claim,
      themes: [THEME],
    })),
    added:
      over.added === false
        ? []
        : [
            {
              claim: 'The change adds a CHANGELOG.md entry.',
              themes: [THEME],
              mustHold: true,
            },
            ...(over.rebase
              ? [
                  {
                    claim: REBASE,
                    themes: [THEME],
                    mustHold: true,
                  },
                ]
              : []),
          ],
    removed: over.removed ? [{ claim: 'Adds a test.', failed: 4 }] : [],
    tightened: over.tightened
      ? [{ claim: 'Does the task.', rewrite: TIGHTER, flipped: 3 }]
      : [],
    kept: [],
    toMark:
      over.marked === false
        ? []
        : [
            { run: RunId.of('run_1'), position: 0, judgedTwice: true },
            { run: RunId.of('run_2'), position: 1, judgedTwice: false },
          ],
    estimate: Money.of(0.3, 'USD'),
    before: FIGURES,
    createdAt: AT,
  });

describe('a judge proposal', () => {
  it('proposes the station’s claims without the removed ones, then the added ones', () => {
    expect(started({ removed: true }).proposedClaims).toEqual([
      'Does the task.',
      'The change adds a CHANGELOG.md entry.',
    ]);
  });

  it('marks only the runs it asked for once each, and reads once none is pending', () => {
    const proposal = started()
      .marked(RunId.of('run_1'), { results: [false], inapplicable: [] })
      .marked(RunId.of('run_1'), null)
      .marked(RunId.of('run_3'), null);

    expect(proposal.allMarked).toBe(false);
    expect(proposal.marksAt(0)).toEqual({ results: [false], inapplicable: [] });

    const done = proposal.marked(RunId.of('run_2'), null);

    expect(done.allMarked).toBe(true);
    expect(done.marksAt(1)).toBeNull();
    expect(done.markedTooFew).toBe(false);
    expect(
      started().marked(RunId.of('run_1'), {
        results: [true, true],
        inapplicable: [],
      }).marks[0],
    ).toMatchObject({ state: 'failed' });
  });

  it('reads too few marks when an added claim could mark no run', () => {
    expect(started({ marked: false }).markedTooFew).toBe(true);
  });

  it('asks for no marks when it only removes a claim', () => {
    const proposal = started({ added: false, removed: true });

    expect(proposal.marks).toEqual([]);
    expect(proposal.allMarked).toBe(true);
  });

  it('is proposed only when the reading moves toward live', () => {
    expect(() =>
      started().proposed(
        { before: FIGURES, after: FIGURES },
        [],
        STANDARD,
        ConfigPullRequestId.of('pr_1'),
        AT,
      ),
    ).toThrow(InconsistentStateError);
  });

  it('removes a claim only when that passes more work people accepted', () => {
    const removing = started({ added: false, removed: true });

    expect(
      removing.movesTowardLive(
        { before: FIGURES, after: TOWARD_LIVE },
        STANDARD,
      ),
    ).toBe(false);
    expect(
      started().movesTowardLive(
        { before: FIGURES, after: TOWARD_LIVE },
        STANDARD,
      ),
    ).toBe(true);
  });

  it('names its pull request once proposed, and concludes only once', () => {
    const proposed = started().proposed(
      { before: FIGURES, after: TOWARD_LIVE },
      [],
      STANDARD,
      ConfigPullRequestId.of('pr_1'),
      AT,
    );

    expect(proposed.stage).toBe('proposed');
    expect(proposed.pullRequestId?.value).toBe('pr_1');
    expect(() => proposed.declinedAs('no-better', null, AT)).toThrow(
      InconsistentStateError,
    );
  });

  it('cannot propose nothing', () => {
    expect(() => started({ added: false })).toThrow(InconsistentStateError);
  });
});

describe('a judge proposal with must-hold claims (DOP-66)', () => {
  it('proposes its added claims as must-hold, with the station’s that stay and those it makes must-hold', () => {
    expect(
      started({ removed: true, mustHold: ['Adds a test.'] }).proposedMustHold,
    ).toEqual(['The change adds a CHANGELOG.md entry.']);
    expect(
      started({ added: false, hardened: ['Adds a test.'] }).proposedMustHold,
    ).toEqual(['Adds a test.']);
    expect(started({ mustHold: ['Does the task.'] }).proposedMustHold).toEqual([
      'Does the task.',
      'The change adds a CHANGELOG.md entry.',
    ]);
  });

  it('makes must-hold only a claim of the station that need not hold yet and stays', () => {
    expect(() => started({ hardened: ['Not a claim.'] })).toThrow(
      InconsistentStateError,
    );
    expect(() =>
      started({ hardened: ['Adds a test.'], mustHold: ['Adds a test.'] }),
    ).toThrow(InconsistentStateError);
    expect(() =>
      started({ hardened: ['Adds a test.'], removed: true }),
    ).toThrow(InconsistentStateError);
    expect(() => started({ mustHold: ['Not a claim.'] })).toThrow(
      InconsistentStateError,
    );
  });

  it('changes the claims by making one must-hold, asking for no marks, and only when that fails more sent-back work', () => {
    const hardening = started({ added: false, hardened: ['Adds a test.'] });

    expect(hardening.changesClaims).toBe(true);
    expect(hardening.marks).toEqual([]);
    expect(
      hardening.movesTowardLive(
        { before: FIGURES, after: TOWARD_LIVE },
        STANDARD,
      ),
    ).toBe(true);
    expect(
      hardening.movesTowardLive({ before: FIGURES, after: FIGURES }, STANDARD),
    ).toBe(false);
  });
});

describe('a judge proposal that takes only some of its changes (DOP-67)', () => {
  const effect = (claim: string, taken: boolean) => ({
    claim,
    change: 'add' as const,
    after: TOWARD_LIVE,
    taken,
  });
  const twoAdded = () =>
    started({ rebase: true })
      .marked(RunId.of('run_1'), { results: [true, false], inapplicable: [1] })
      .marked(RunId.of('run_2'), null);

  it('reads the marks of the chosen added claims only, on the runs marked on all of them', () => {
    const proposal = twoAdded();

    expect(proposal.marksWith([{ claim: REBASE, change: 'add' }], 0)).toEqual({
      results: [false],
      inapplicable: [0],
    });
    expect(proposal.marksWith([], 0)).toEqual({
      results: [],
      inapplicable: [],
    });
    expect(proposal.marksWith([], 1)).toBeNull();
    expect(proposal.changeWith([{ claim: CHANGELOG, change: 'add' }])).toEqual({
      added: [CHANGELOG],
      removed: [],
      mustHold: [CHANGELOG],
      onMarkedRuns: true,
    });
  });

  it('proposes only the changes it takes', () => {
    const proposed = twoAdded().proposed(
      { before: FIGURES, after: TOWARD_LIVE },
      [effect(CHANGELOG, true), effect(REBASE, false)],
      STANDARD,
      ConfigPullRequestId.of('pr_1'),
      AT,
    );

    expect(proposed.proposedClaims).toEqual([
      'Does the task.',
      'Adds a test.',
      CHANGELOG,
    ]);
    expect(proposed.proposedMustHold).toEqual([CHANGELOG]);
    expect(proposed.takenAdded.map((each) => each.claim)).toEqual([CHANGELOG]);
  });

  it('takes a change when it proposes one, and reads each change, and only those', () => {
    expect(() =>
      twoAdded().proposed(
        { before: FIGURES, after: TOWARD_LIVE },
        [effect(CHANGELOG, false), effect(REBASE, false)],
        STANDARD,
        ConfigPullRequestId.of('pr_1'),
        AT,
      ),
    ).toThrow(InconsistentStateError);
    expect(() =>
      twoAdded().declinedAs(
        'no-better',
        { before: FIGURES, after: FIGURES },
        AT,
        [effect(CHANGELOG, false)],
      ),
    ).toThrow(InconsistentStateError);
  });
});

describe('a judge proposal that rewords the claims its judge marks differently twice (DOP-71)', () => {
  const TIGHTEN = { claim: 'Does the task.', change: 'tighten' as const };
  const steadier = {
    before: { compared: 2, agreed: 1 },
    after: { compared: 2, agreed: 2 },
    flips: { before: 1, after: 0 },
  };
  const rewording = () =>
    started({ added: false, tightened: true, mustHold: ['Does the task.'] });

  it('marks each run twice on the rewrite, and reads each mark apart', () => {
    const proposal = rewording()
      .marked(RunId.of('run_1'), { results: [true], inapplicable: [] })
      .marked(RunId.of('run_1'), { results: [false], inapplicable: [] }, 1);

    expect(proposal.markedClaims).toEqual([TIGHTER]);
    // Only the run the judge judged twice is marked twice.
    expect(
      proposal.marks.map((each) => [each.run, each.mark, each.state]),
    ).toEqual([
      ['run_1', 0, 'marked'],
      ['run_2', 0, 'pending'],
      ['run_1', 1, 'marked'],
    ]);
    expect(proposal.marksOf(RunId.of('run_1'))).toEqual([0, 1]);
    expect(proposal.marksWith([TIGHTEN], 0, 1)).toEqual({
      results: [false],
      inapplicable: [],
    });
    expect(proposal.changeWith([TIGHTEN])).toEqual({
      added: [TIGHTER],
      removed: ['Does the task.'],
      tightened: [{ claim: 'Does the task.', rewrite: TIGHTER }],
      mustHold: [TIGHTER],
      onMarkedRuns: true,
    });
  });

  it('proposes the rewrite in place of its claim, still must-hold, once the judge agrees with itself more often', () => {
    const effect = {
      ...TIGHTEN,
      after: FIGURES,
      taken: true,
      agreement: steadier,
    };
    const proposed = rewording().proposed(
      { before: FIGURES, after: FIGURES, agreement: steadier },
      [effect],
      STANDARD,
      ConfigPullRequestId.of('pr_1'),
      AT,
    );

    expect(proposed.proposedClaims).toEqual([TIGHTER, 'Adds a test.']);
    expect(proposed.proposedMustHold).toEqual([TIGHTER]);
    expect(proposed.agreement).toEqual(steadier);
    expect(() =>
      rewording().proposed(
        {
          before: FIGURES,
          after: FIGURES,
          agreement: { ...steadier, after: steadier.before },
        },
        [effect],
        STANDARD,
        ConfigPullRequestId.of('pr_1'),
        AT,
      ),
    ).toThrow(InconsistentStateError);
  });

  it('reads an added claim and a rewrite from the same marks, each at its place', () => {
    const both = started({ tightened: true })
      .marked(RunId.of('run_1'), { results: [false, true], inapplicable: [1] })
      .marked(
        RunId.of('run_1'),
        { results: [true, false], inapplicable: [] },
        1,
      );

    expect(both.markedClaims).toEqual([CHANGELOG, TIGHTER]);
    expect(
      both.changeWith([TIGHTEN, { claim: CHANGELOG, change: 'add' }]),
    ).toMatchObject({ added: [CHANGELOG, TIGHTER] });
    expect(
      both.marksWith([TIGHTEN, { claim: CHANGELOG, change: 'add' }], 0),
    ).toEqual({ results: [false, true], inapplicable: [1] });
    expect(both.marksWith([TIGHTEN], 0)).toEqual({
      results: [true],
      inapplicable: [0],
    });
    expect(both.marksWith([TIGHTEN], 0, 1)).toEqual({
      results: [false],
      inapplicable: [],
    });
  });

  it('rewrites only a claim of the judge it does not otherwise change', () => {
    expect(() =>
      started({ hardened: ['Does the task.'], tightened: true }),
    ).toThrow(InconsistentStateError);
  });
});

describe('a judge proposal that loosens the judge, read on no work people sent back (R11-P3-20)', () => {
  const ACCEPTED_ONLY = figuresOf({
    runs: 40,
    succeeded: 16,
    uncorrectedTasks: 20,
    pairedTasks: 20,
    discordantTasks: 0,
  });
  const LOOSER = figuresOf({
    runs: 40,
    succeeded: 38,
    uncorrectedTasks: 20,
    pairedTasks: 20,
    discordantTasks: 0,
  });
  const blind = { before: ACCEPTED_ONLY, after: LOOSER };
  const REMOVE = { claim: 'Adds a test.', change: 'remove' as const };
  const removing = () => started({ added: false, removed: true });
  const held = () => removing().heldOn(blind, [], STANDARD, AT);

  it('is held rather than proposed, and names no pull request', () => {
    expect(removing().holdsWith(blind, [])).toBe(true);
    expect(() =>
      removing().proposed(
        blind,
        [],
        STANDARD,
        ConfigPullRequestId.of('pr_1'),
        AT,
      ),
    ).toThrow(InconsistentStateError);
    expect(held()).toMatchObject({
      stage: 'held',
      isHeld: true,
      pullRequestId: null,
      after: LOOSER,
    });
    expect(held().takes(REMOVE)).toBe(true);
  });

  it('is proposed as before once its reading read work people sent back', () => {
    const read = {
      before: figuresOf({
        runs: 40,
        succeeded: 16,
        uncorrectedTasks: 20,
        pairedTasks: 20,
        discordantTasks: 0,
        sentBackRuns: 6,
        sentBackSucceeded: 0,
        sentBackTasks: 6,
      }),
      after: figuresOf({
        runs: 40,
        succeeded: 38,
        uncorrectedTasks: 20,
        pairedTasks: 20,
        discordantTasks: 0,
        sentBackRuns: 6,
        sentBackSucceeded: 0,
        sentBackTasks: 6,
      }),
    };

    expect(removing().holdsWith(read, [])).toBe(false);
    expect(() => removing().heldOn(read, [], STANDARD, AT)).toThrow(
      InconsistentStateError,
    );
    expect(
      removing().proposed(
        read,
        [],
        STANDARD,
        ConfigPullRequestId.of('pr_1'),
        AT,
      ).stage,
    ).toBe('proposed');
  });

  it('is held when it also adds or rewords a claim, as the removal still loosens it', () => {
    expect(started({ removed: true }).holdsWith(blind, [])).toBe(true);
    expect(
      started({ added: false, removed: true, tightened: true }).holdsWith(
        blind,
        [],
      ),
    ).toBe(true);
  });

  it('is not held when it only tightens the judge', () => {
    expect(
      started({}).holdsWith(
        { before: ACCEPTED_ONLY, after: ACCEPTED_ONLY },
        [],
      ),
    ).toBe(false);
  });

  it('is replaced by a newer hold at the station, and only by one', () => {
    const newer = started({ added: false, removed: true }, 'proposal_2').heldOn(
      blind,
      [],
      STANDARD,
      AT,
    );

    const sent = newer.sentByAPerson(ConfigPullRequestId.of('pr_1'), AT);

    expect(held().supersededBy(newer, AT).stage).toBe('released');
    expect(held().supersededBy(sent, AT).stage).toBe('released');
    expect(held().supersededBy(held(), AT).stage).toBe('held');
    expect(held().supersededBy(removing(), AT).stage).toBe('held');
    expect(removing().supersededBy(newer, AT).stage).toBe('proving');
  });

  it('is released by a later reading, on another replay, that read work people sent back', () => {
    const later = (replay: string, sentBackRuns: number) => ({
      replayId: ReplayId.of(replay),
      figures: figuresOf({
        runs: 40,
        succeeded: 16,
        uncorrectedTasks: 20,
        pairedTasks: 20,
        discordantTasks: 0,
        sentBackRuns,
        sentBackSucceeded: 0,
        sentBackTasks: sentBackRuns,
      }),
    });

    expect(held().releasedBy(later('replay_2', 6), AT).stage).toBe('released');
    expect(held().releasedBy(later('replay_2', 0), AT).stage).toBe('held');
    expect(held().releasedBy(later('replay_1', 6), AT).stage).toBe('held');
    expect(removing().releasedBy(later('replay_2', 6), AT).stage).toBe(
      'proving',
    );
  });

  it('is sent by a person anyway, and only when held', () => {
    const sent = held().sentByAPerson(ConfigPullRequestId.of('pr_1'), AT);

    expect(sent.stage).toBe('proposed');
    expect(sent.pullRequestId?.value).toBe('pr_1');
    expect(sent.proposedClaims).toEqual(['Does the task.']);
    expect(() =>
      removing().sentByAPerson(ConfigPullRequestId.of('pr_1'), AT),
    ).toThrow(NoHeldJudgeProposalError);
    expect(() =>
      sent.sentByAPerson(ConfigPullRequestId.of('pr_2'), AT),
    ).toThrow(NoHeldJudgeProposalError);
  });
});

const stateOf = (proposal: JudgeProposal) => ({
  id: proposal.id,
  station: proposal.station,
  stationKey: proposal.stationKey,
  setId: proposal.setId,
  replayId: proposal.replayId,
  seedCandidateId: proposal.seedCandidateId,
  fingerprint: proposal.fingerprint,
  rubricVersion: proposal.rubricVersion,
  origin: proposal.origin,
  evidence: proposal.evidence,
  claims: proposal.claims,
  passThreshold: proposal.passThreshold,
  mustHold: proposal.mustHold,
  added: proposal.added,
  removed: proposal.removed,
  kept: proposal.kept,
  hardened: proposal.hardened,
  tightened: proposal.tightened,
  loosened: proposal.loosened,
  marks: proposal.marks,
  effects: proposal.effects,
  estimate: proposal.estimate,
  stage: proposal.stage,
  before: proposal.before,
  after: proposal.after,
  agreement: proposal.agreement,
  declined: proposal.declined,
  pullRequestId: proposal.pullRequestId,
  createdAt: proposal.createdAt,
  concludedAt: proposal.concludedAt,
  version: proposal.version,
});

describe('a judge draft a person takes (R11-P2-93, R11-P2-97)', () => {
  const LOOSER = 'Adds a test, where the task asks for it.';

  const drafted = (
    over: { readonly mustHold?: string[]; readonly added?: boolean } = {},
  ) =>
    JudgeProposal.draft({
      id: JudgeProposalId.of('proposal_draft'),
      station: {
        workspaceId: WorkspaceId.of('ws_1'),
        teamId: TeamId.of('team_1'),
        lineId: LineId.of('line_1'),
        stationId: StationId.of('station_1'),
      },
      stationKey: 'implementation',
      setId: ReplaySetId.of('set_1'),
      replayId: ReplayId.of('replay_1'),
      seedCandidateId: CandidateId.of('candidate_1'),
      fingerprint: StationFingerprint.of('a'.repeat(64)),
      rubricVersion: null,
      evidence: 'draft_1',
      claims: ['Does the task.', 'Adds a test.'],
      passThreshold: 1,
      mustHold: over.mustHold ?? [],
      added:
        over.added === false
          ? []
          : [{ claim: CHANGELOG, themes: [THEME], mustHold: true }],
      loosened: [
        {
          claim: 'Adds a test.',
          rewrite: LOOSER,
          failed: 4,
          reasons: ['The task fixes a typo.'],
        },
      ],
      before: FIGURES,
      pullRequestId: ConfigPullRequestId.of('pr_draft'),
      currency: 'USD',
      at: AT,
    });

  it('concludes proposed with its pull request, unproved and free', () => {
    const draft = drafted();

    expect(draft.isDraft).toBe(true);
    expect(draft.stage).toBe('proposed');
    expect(draft.after).toBeNull();
    expect(draft.marks).toEqual([]);
    expect(draft.estimate.amount).toBe(0);
    expect(draft.pullRequestId?.value).toBe('pr_draft');
  });

  it('limits the claim in place and adds the drafted claim as must-hold', () => {
    const draft = drafted({ mustHold: ['Does the task.'] });

    expect(draft.proposedClaims).toEqual(['Does the task.', LOOSER, CHANGELOG]);
    expect(draft.proposedMustHold).toEqual(['Does the task.', CHANGELOG]);
    expect(drafted({ added: false }).proposedClaims).toEqual([
      'Does the task.',
      LOOSER,
    ]);
  });

  it('loosens only in a draft, and only a claim of the judge that need not hold', () => {
    expect(() =>
      JudgeProposal.rehydrate({
        ...stateOf(drafted()),
        stage: 'proving',
        pullRequestId: null,
      }),
    ).toThrow(InconsistentStateError);
    expect(() =>
      JudgeProposal.rehydrate({ ...stateOf(drafted()), origin: 'proof' }),
    ).toThrow(InconsistentStateError);
    expect(() => drafted({ mustHold: ['Adds a test.'] })).toThrow(
      InconsistentStateError,
    );
    expect(() =>
      JudgeProposal.rehydrate({
        ...stateOf(drafted()),
        loosened: [
          { claim: 'Not a claim.', rewrite: LOOSER, failed: 1, reasons: [] },
        ],
      }),
    ).toThrow(InconsistentStateError);
  });

  it('is no draft while Spotlight proves it, nor once a proof concludes proposed', () => {
    expect(started().isDraft).toBe(false);
    expect(started().origin).toBe('proof');
    expect(drafted().origin).toBe('draft');
  });
});

describe('a judge claim Spotlight tried and declined (R11-P3-17)', () => {
  const READING = {
    replayId: ReplayId.of('replay_1'),
    fingerprint: StationFingerprint.of('a'.repeat(64)),
    rubricVersion: null,
  };
  const WORSE = figuresOf({
    runs: 10,
    succeeded: 5,
    uncorrectedTasks: 5,
    pairedTasks: 10,
    discordantTasks: 0,
    sentBackRuns: 10,
    sentBackSucceeded: 6,
    sentBackTasks: 5,
  });

  it('says when, and that it failed more accepted work', () => {
    expect(
      started()
        .declinedAs('no-better', { before: FIGURES, after: WORSE }, AT)
        .declinedClaimOn(READING, STANDARD),
    ).toEqual({
      at: AT,
      claims: [CHANGELOG],
      result: {
        kind: 'accepted-worse',
        succeeded: 5,
        runs: 10,
        succeededBefore: 9,
        runsBefore: 10,
      },
    });
  });

  it('says what the judge still passed while accepted work held, only while that is over the bar', () => {
    expect(
      started()
        .declinedAs('no-better', { before: FIGURES, after: FIGURES }, AT)
        .declinedClaimOn(READING, STANDARD)?.result,
    ).toEqual({ kind: 'sent-back-passed', passed: 9, runs: 10 });
    expect(
      started()
        .declinedAs('no-better', { before: FIGURES, after: TOWARD_LIVE }, AT)
        .declinedClaimOn(READING, STANDARD),
    ).toEqual({ at: AT, claims: [CHANGELOG], result: null });
  });

  it('counts only a no-better decline that added or hardened a claim, on the current reading', () => {
    const declined = started().declinedAs('no-better', null, AT);

    expect(declined.declinedClaimOn(READING, STANDARD)).toEqual({
      at: AT,
      claims: [CHANGELOG],
      result: null,
    });
    expect(
      declined.declinedClaimOn(
        { ...READING, replayId: ReplayId.of('replay_2') },
        STANDARD,
      ),
    ).toBeNull();
    expect(
      declined.declinedClaimOn(
        { ...READING, fingerprint: StationFingerprint.of('b'.repeat(64)) },
        STANDARD,
      ),
    ).toBeNull();
    expect(
      started()
        .declinedAs('unjudged', null, AT)
        .declinedClaimOn(READING, STANDARD),
    ).toBeNull();
    expect(
      started({ added: false, tightened: true })
        .declinedAs('no-better', null, AT)
        .declinedClaimOn(READING, STANDARD),
    ).toBeNull();
    expect(started().declinedClaimOn(READING, STANDARD)).toBeNull();
  });
});
