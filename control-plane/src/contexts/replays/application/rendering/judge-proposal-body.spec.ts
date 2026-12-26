import { JudgeProposalBody } from '@replays/application/rendering/judge-proposal-body';
import { figuresOf } from '@replays/domain/services/replay-calibration';
import { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import { describe, expect, it } from 'vitest';

const DOCS =
  'The change updates the docs (runbook, README endpoint list) that describe the changed endpoint.';

const REBASE = 'The branch is rebased on the latest main before hand-off.';

const THEME = {
  key: 'docs-not-updated-with-api-change',
  summary: 'An API change was made without updating the docs.',
  corrections: 3,
  tasks: 3,
};

const figures = (accepted: number, sentBack: number) =>
  figuresOf({
    runs: 2,
    succeeded: accepted,
    uncorrectedTasks: 1,
    sentBackRuns: 18,
    sentBackSucceeded: sentBack,
    sentBackTasks: 9,
    pairedTasks: 10,
    discordantTasks: 0,
  });

// tp-a Implementation, as qa-tidepool#538 would read with DOP-67.
const body = JudgeProposalBody.of({
  stationKey: 'implementation',
  lineKey: 'tp-a',
  added: [{ claim: DOCS, themes: [THEME], mustHold: true }],
  removed: [],
  kept: [],
  hardened: [],
  tightened: [],
  effects: [
    { claim: DOCS, change: 'add', after: figures(2, 0), taken: true },
    { claim: REBASE, change: 'add', after: figures(0, 0), taken: false },
  ],
  before: figures(2, 16),
  after: figures(2, 0),
  agreement: null,
  standard: CalibrationStandard.of({}),
  marked: 20,
  spent: null,
});

describe('the body of a judge proposal (DOP-67)', () => {
  it('shows each share on the side of its bar that it is on', () => {
    const said = JudgeProposalBody.of({
      stationKey: 'implementation',
      lineKey: 'tp-a',
      added: [],
      removed: [],
      kept: [],
      hardened: [],
      tightened: [],
      effects: [],
      before: { ...figures(2, 0), discordance: 9 / 44 },
      after: { ...figures(2, 0), discordance: 8 / 44 },
      agreement: {
        before: { agreed: 35, compared: 44 },
        after: { agreed: 36, compared: 44 },
        flips: { before: 0, after: 0 },
      },
      standard: CalibrationStandard.of({}),
      marked: 0,
      spent: null,
    });

    expect(said).toContain(
      "The judge gave the same verdict twice for 79.5% (35 of 44) of the runs it judged twice with the station's claims, and for 82% (36 of 44) with the proposed ones; Spotlight needs at least 80%.",
    );
    expect(said).toMatch(
      /A\/A discordance \| 20\.5% .* \| 18% .* at most 20% /,
    );
  });

  it('says what each proposed claim does on its own', () => {
    expect(body).toContain(
      `- “${DOCS}” (must hold)\n  - from \`docs-not-updated-with-api-change\`: An API change was made without updating the docs. (3 corrections on 3 tasks)\n  - on its own: sent back 16 → 0 of 18 succeed`,
    );
  });

  it('lists the claims it leaves out, one per line, with the side each makes worse', () => {
    expect(body).toContain(
      `## Left out\n\nSpotlight proved these too, and leaves them out: a proposal makes no side worse, and takes a change only when it helps on its own.\n\n- Add “${REBASE}”: on its own it reads worse on work people accepted (accepted 2 → 0 of 2 succeed; sent back 16 → 0 of 18 succeed).`,
    );
  });

  it('says plainly when a side is too thin to decide the reading', () => {
    expect(body).toContain(
      'The first runs people accepted are thin: 1 task, and a side needs 5 to decide the reading. Spotlight proposes no change that makes them worse, but reads too little there to say the judge tracks them.',
    );
    expect(body).not.toContain('first runs people sent back are thin');
  });

  it('claims a move toward live only with no side worse', () => {
    expect(body).toContain(
      'With the proposed changes, the reading moves toward live and no side gets worse:',
    );
    expect(body).toContain(
      '| Replays of first runs people accepted that succeed | 100% (2 of 2) | 100% (2 of 2) | at least 70% |',
    );
  });
});

describe('the body of a judge proposal that only loosens the judge, with no work people sent back read (R11-P3-20)', () => {
  // r11-a Code Review, as qa-tidepool#723 read: two claims removed, the sent-back side "not read (0 of 0)".
  const unread = (succeeded: number) =>
    figuresOf({
      runs: 17,
      succeeded,
      uncorrectedTasks: 17,
      pairedTasks: 17,
      discordantTasks: 0,
    });
  const loosening = JudgeProposalBody.of({
    stationKey: 'code-review',
    lineKey: 'r11-a',
    added: [],
    removed: [{ claim: REBASE, failed: 7 }],
    kept: [],
    hardened: [],
    tightened: [],
    effects: [
      { claim: REBASE, change: 'remove', after: unread(13), taken: true },
    ],
    before: unread(10),
    after: unread(13),
    agreement: null,
    standard: CalibrationStandard.of({}),
    marked: 0,
    spent: null,
  });

  it('says in one sentence that it could not check the judge still fails work people send back, and claims no more than the sides it read', () => {
    expect(loosening).toContain(
      'Spotlight could not check that the judge still fails work people send back: it read none.',
    );
    expect(loosening).toContain(
      'the reading moves toward live and no side it read gets worse:',
    );
    expect(body).not.toContain('could not check');
  });
});

describe('the body of a judge proposal that rewords claims (DOP-71)', () => {
  const FINDINGS =
    'The note lists each finding with its severity, its file and line, what goes wrong and what would fix it, or says plainly that it found nothing.';
  const REWRITE = `${FINDINGS} It is met only when the note says so in so many words.`;
  const before = figuresOf({
    runs: 18,
    succeeded: 12,
    uncorrectedTasks: 9,
    sentBackRuns: 26,
    sentBackSucceeded: 11,
    sentBackTasks: 9,
    pairedTasks: 19,
    discordantTasks: 5,
  });
  const agreement = {
    before: { compared: 57, agreed: 43 },
    after: { compared: 57, agreed: 47 },
    flips: { before: 5, after: 1 },
  };
  const reworded = JudgeProposalBody.of({
    stationKey: 'code-review',
    lineKey: 'tp-a',
    added: [],
    removed: [],
    kept: [],
    hardened: [],
    tightened: [{ claim: FINDINGS, rewrite: REWRITE, flipped: 5 }],
    effects: [
      {
        claim: FINDINGS,
        change: 'tighten',
        after: before,
        taken: true,
        agreement,
      },
    ],
    before,
    after: before,
    agreement,
    standard: CalibrationStandard.of({}),
    marked: 114,
    spent: '17.10 USD',
  });

  it('gives each rewrite with its before and after, read alone', () => {
    expect(reworded).toContain(`- “${FINDINGS}” becomes “${REWRITE}”`);
    expect(reworded).toContain(
      '| “The note lists each finding with its severity, its file and line, what goes wro…” | 5 → 1 of 57 | 75% (43 of 57) → 82% (47 of 57) | 67% → 67% | 42% → 42% | 26% → 26% |',
    );
  });

  it('says how often the judge agrees with itself, against its bar', () => {
    expect(reworded).toContain(
      "The judge gave the same verdict twice for 75% (43 of 57) of the runs it judged twice with the station's claims, and for 82% (47 of 57) with the proposed ones; Spotlight needs at least 80%.",
    );
    expect(reworded).toContain(
      '114 marks of the added and reworded claims for 17.10 USD. With the proposed changes, no side of the reading gets worse',
    );
  });
});
