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
  effects: [
    { claim: DOCS, change: 'add', after: figures(2, 0), taken: true },
    { claim: REBASE, change: 'add', after: figures(0, 0), taken: false },
  ],
  before: figures(2, 16),
  after: figures(2, 0),
  standard: CalibrationStandard.of({}),
  marked: 20,
  spent: null,
});

describe('the body of a judge proposal (DOP-67)', () => {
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
