import {
  type CorrectionTheme,
  claimCovers,
  claimOfTheme,
  leftOutClaimOf,
  claimsToHoldOf,
  enforcementOf,
  judgeClaimOf,
  missingClaimsOf,
} from '@replays/domain/services/judge-claim-themes';
import { describe, expect, it } from 'vitest';

const day = (n: number): Date => new Date(Date.UTC(2026, 11, n));

const theme = (
  summary: string,
  corrections: readonly [string, number][],
  over: Partial<CorrectionTheme> = {},
): CorrectionTheme => ({
  key: summary.slice(0, 12),
  summary,
  surfaced: false,
  corrections: corrections.map(([taskId, at]) => ({ taskId, at: day(at) })),
  ...over,
});

const TESTS_CLAIM =
  'The change adds or updates tests that check what it changes, so that they would fail without it.';

const CLAIMS = [
  'The change does what the spec describes.',
  'The change adds nothing the spec rules out, and whatever else it adds is small and serves the spec, such as docs for it.',
  TESTS_CLAIM,
  'The typecheck and the tests pass after the change.',
];

const CHANGELOG =
  'The change was made without adding a CHANGELOG.md entry describing it.';

const REBASE =
  'The branch was handed off for review without rebasing on the latest main, so it conflicted with main again, here and in the review.';

describe('a claim from what people keep correcting', () => {
  it('says what the work does, in the style of the station’s claims', () => {
    expect(claimOfTheme(CHANGELOG)).toBe(
      'The change adds a CHANGELOG.md entry describing it.',
    );
    expect(claimOfTheme(REBASE)).toBe(
      'The branch is rebased on the latest main before hand-off.',
    );
    expect(
      claimOfTheme(
        'An API change was made without updating the docs (runbook, README endpoint list) that describe the changed endpoints.',
      ),
    ).toBe(
      'The change updates the docs (runbook, README endpoint list) that describe the changed endpoints.',
    );
    expect(
      claimOfTheme(
        'The agent submitted a code change without adding or updating a test that fails without it.',
      ),
    ).toBe('The change adds or updates a test that fails without it.');
  });

  it('reads what a pattern says the agent skipped as what the change does, for a draft only (R11-P2-93)', () => {
    const skipped =
      'The agent skipped updating the hand-written API spec file (openapi.yaml) for the changed endpoints.';

    expect(leftOutClaimOf(skipped)).toBe(
      'The change updates the hand-written API spec file (openapi.yaml) for the changed endpoints.',
    );
    expect(claimOfTheme(skipped)).toMatch(/^The run avoids what/);
  });

  it('keeps the proven path on “without …” where a summary has both words', () => {
    const mixed =
      'The agent skipped tests and opened the PR without adding a CHANGELOG entry.';

    expect(claimOfTheme(mixed)).toBe('The change adds a CHANGELOG entry.');
    expect(leftOutClaimOf(mixed)).toBeNull();
  });

  it('drafts no claim from a summary that names no work left out', () => {
    expect(
      leftOutClaimOf('The agent edits generated files by hand.'),
    ).toBeNull();
  });

  it('names the mistake when the theme does not say what was left out', () => {
    expect(
      claimOfTheme(
        'The hand-off note claims checks pass when the run output shows they fail.',
      ),
    ).toBe(
      "The run avoids what this station's work was sent back for: The hand-off note claims checks pass when the run output shows they fail.",
    );
  });

  it('knows a claim that already checks a theme', () => {
    expect(
      claimCovers(
        TESTS_CLAIM,
        'The agent submitted a code change without adding or updating a test that fails without it.',
      ),
    ).toBe(true);
    expect(claimCovers(TESTS_CLAIM, CHANGELOG)).toBe(false);
  });
});

describe('the claims a station’s judge is missing', () => {
  it('proposes one for each recurring theme no claim checks, and none for a theme seen once', () => {
    const missing = missingClaimsOf(
      [
        theme(CHANGELOG, [
          ['t1', 1],
          ['t2', 2],
          ['t3', 3],
        ]),
        theme(
          'The agent submitted a code change without adding or updating a test that fails without it.',
          [
            ['t4', 1],
            ['t5', 2],
            ['t6', 3],
          ],
        ),
        theme(REBASE, [['t7', 1]]),
      ],
      CLAIMS,
    );

    expect(missing.map((each) => each.claim)).toEqual([
      'The change adds a CHANGELOG.md entry describing it.',
    ]);
  });

  it('counts a surfaced theme as recurring, and gives themes that read the same one claim', () => {
    const missing = missingClaimsOf(
      [
        theme(REBASE, [['t1', 1]], { surfaced: true }),
        theme(
          'The branch was handed off without rebasing on the latest main, so it could not merge.',
          [
            ['t2', 1],
            ['t3', 2],
            ['t4', 3],
          ],
        ),
      ],
      CLAIMS,
    );

    expect(missing).toHaveLength(1);
    expect(missing[0]?.themes).toHaveLength(2);
  });
});

describe('whether the team enforces a claim the judge fails accepted work on', () => {
  const tests = theme(
    'The agent submitted a code change without adding or updating a test that fails without it.',
    [
      ['t1', 10],
      ['t2', 11],
      ['t3', 12],
    ],
  );

  it('keeps it when people started correcting work for it after the accepted runs it fails', () => {
    expect(
      enforcementOf(TESTS_CLAIM, [tests], [day(2), day(4), day(9)]),
    ).toEqual({
      keep: true,
      theme: tests,
      since: day(10),
      olderRuns: 3,
      runs: 3,
    });
  });

  it('relaxes it when no one corrects work for it', () => {
    expect(enforcementOf(TESTS_CLAIM, [], [day(2)])).toEqual({ keep: false });
  });

  it('relaxes it when people accepted work failing it after their last correction for it', () => {
    expect(enforcementOf(TESTS_CLAIM, [tests], [day(2), day(20)])).toEqual({
      keep: false,
    });
  });

  it('relaxes it when the corrections for it are on one task alone', () => {
    expect(
      enforcementOf(
        TESTS_CLAIM,
        [
          theme(tests.summary, [
            ['t1', 10],
            ['t1', 11],
          ]),
        ],
        [day(2)],
      ),
    ).toEqual({ keep: false });
  });
});

describe('the claims a station’s judge checks but should hold (DOP-66)', () => {
  const NO_TEST = theme(
    'The agent submitted a code change without adding or updating a test that fails without it.',
    [
      ['t4', 1],
      ['t5', 2],
      ['t6', 3],
    ],
  );

  it('proposes the claim that checks a recurring theme, once for its themes', () => {
    const holding = claimsToHoldOf(
      [
        NO_TEST,
        { ...NO_TEST, key: 'other-key' },
        theme(CHANGELOG, [['t1', 1]]),
      ],
      CLAIMS,
      [],
    );

    expect(holding.map((each) => each.claim)).toEqual([TESTS_CLAIM]);
    expect(holding[0]?.themes).toHaveLength(2);
  });

  it('leaves a claim that already must hold, and a theme no claim checks', () => {
    expect(claimsToHoldOf([NO_TEST], CLAIMS, [TESTS_CLAIM])).toEqual([]);
    expect(
      claimsToHoldOf(
        [
          theme(CHANGELOG, [
            ['t1', 1],
            ['t2', 2],
            ['t3', 3],
          ]),
        ],
        CLAIMS,
        [],
      ),
    ).toEqual([]);
  });
});

describe("the judge's claim a pattern's claim gates on (R11-P1-76)", () => {
  // r11-c's Implementation judge, as its replays' verdicts list its claims, and its CHANGELOG.md pattern's claim as maintenance words it.
  const SUMMARY =
    'The agent left out the CHANGELOG line under Unreleased for a user-visible change.';
  const JUDGE = [
    'The change does what the spec describes.',
    'The change adds nothing the spec rules out, and whatever else it adds is small and serves the spec, such as docs for it.',
    'The change matches the surrounding code.',
    'The change adds or updates tests that check what it changes, so that they would fail without it.',
    'The typecheck and the tests pass after the change.',
    'The change uses no `any` and adds no `@ts-ignore`.',
    'The note says what logging, metrics or alerts the change adds, or that the spec named none.',
    "The change is pushed to the task's branch.",
    'The run opened no pull request.',
    'The note says what the run changed and how it was tested, and names what the spec did not anticipate or says it anticipated everything.',
    `The run avoids what this station's work was sent back for: ${SUMMARY}`,
  ];
  const PATTERN = `The run does the work its task asks for, without this mistake people kept correcting in this station's work: ${SUMMARY}`;
  const THEMES = [
    theme(SUMMARY, [['task_637', 1]]),
    theme('The agent hands off a branch that conflicts with its base.', [
      ['task_700', 1],
    ]),
  ];

  it("finds the judge's own claim that covers the pattern's, though their words differ", () => {
    expect(judgeClaimOf(PATTERN, JUDGE, THEMES)).toBe(
      `The run avoids what this station's work was sent back for: ${SUMMARY}`,
    );
  });

  it("keeps the pattern's claim when the judge marks it as worded, or no claim covers it", () => {
    expect(judgeClaimOf(PATTERN, [...JUDGE, PATTERN], THEMES)).toBe(PATTERN);
    expect(judgeClaimOf(PATTERN, JUDGE.slice(0, -1), THEMES)).toBe(PATTERN);
  });

  it('never takes a short generic claim that shares a few words with the pattern’s lead for it', () => {
    const generic = [
      "The change is pushed to the task's branch.",
      'The run does the work the task asks for.',
      'The change does what the spec describes.',
    ];

    expect(judgeClaimOf(PATTERN, generic, THEMES)).toBe(PATTERN);
    expect(judgeClaimOf(PATTERN, JUDGE, [])).toBe(PATTERN);
  });
});
