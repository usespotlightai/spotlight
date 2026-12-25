// What Spotlight says of a maintenance fix before it merges: whether a check of the past mistakes shows that it removes their cause.
//
//   a check on the head catches the mistake         // → proved
//   it catches one and misses another               // → missed
//   it catches one, and flags the corrected code    // → too wide
//   the check ran on an older commit                // → not checked
//   the check could try none of the corrections     // → shows nothing either way
import {
  conclusionOf,
  type FixProof,
  fixProofOf,
  sameFixProof,
} from '@maintenance/domain/services/fix-proof';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import {
  CHECK_OUTCOMES,
  type CheckOutcome,
  HistoryCheck,
} from '@maintenance/domain/value-objects/history-check';
import type { PatternSource } from '@maintenance/domain/value-objects/pattern-source';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

// ---- The fix, and the check that ran before it ----

const RAN_ON = [
  'the head',
  'the head, its repository named in capitals',
  'an older commit',
  'the head of another repository',
  'uncommitted changes',
] as const;

interface Checked {
  readonly on: (typeof RAN_ON)[number];
  readonly outcomes: readonly CheckOutcome[];
}

interface Fix {
  readonly source: PatternSource;
  readonly checked: Checked | null;
  readonly changesConfig: boolean;
}

interface History {
  readonly fix: Fix;
  // What it said of the fix before, to tell whether anything changed.
  readonly earlier: Fix;
}

const CHECKS: readonly (Checked | null)[] = [
  null,
  ...RAN_ON.flatMap((on) =>
    sequences(CHECK_OUTCOMES, on === 'the head' ? 2 : 1)
      .filter((outcomes) => outcomes.length > 0)
      .map((outcomes) => ({ on, outcomes })),
  ),
];

const SOURCES: readonly PatternSource[] = ['corrections', 'usage'];

const FIXES: readonly Fix[] = SOURCES.flatMap((source) =>
  CHECKS.flatMap((checked) =>
    [false, true].map((changesConfig) => ({ source, checked, changesConfig })),
  ),
);

// Few enough to compare each fix with each of them.
const EARLIER: readonly Fix[] = FIXES.filter(
  ({ checked }) => (checked?.outcomes.length ?? 0) <= 1,
);

const HISTORIES: readonly History[] = FIXES.flatMap((fix) =>
  EARLIER.map((earlier) => ({ fix, earlier })),
);

// ---- The model ----

interface Expected {
  readonly kind: string;
  readonly onGitHub: string;
  readonly counted: readonly number[] | null;
  readonly checkedCommit: string | null;
  readonly changesConfig: boolean;
}

const HEAD = '3f9c2a1b7d4e5f60718293a4b5c6d7e8f9012345';
const OLDER = '0123456789abcdef0123456789abcdef01234567';

const proofOf = ({ source, checked, changesConfig }: Fix): Expected => {
  if (source === 'usage') {
    return {
      kind: changesConfig ? 'after-config-apply' : 'after-settling',
      onGitHub: 'neutral',
      counted: null,
      checkedCommit: null,
      changesConfig,
    };
  }

  const onHead =
    checked?.on === 'the head' ||
    checked?.on === 'the head, its repository named in capitals';

  if (!checked || !onHead) {
    return {
      kind: 'not-checked',
      onGitHub: 'failure',
      counted: null,
      checkedCommit: checked?.on === 'an older commit' ? OLDER : null,
      changesConfig,
    };
  }

  const said = { caught: 0, missed: 0, 'too-wide': 0, 'not-checkable': 0 };

  for (const outcome of checked.outcomes) {
    said[outcome] += 1;
  }

  const [kind, onGitHub] = checked.outcomes.includes('missed')
    ? ['missed', 'failure']
    : checked.outcomes.includes('too-wide')
      ? ['too-wide', 'failure']
      : checked.outcomes.includes('caught')
        ? ['proved', 'success']
        : ['nothing-checkable', 'neutral'];

  return {
    kind,
    onGitHub,
    counted: [
      said.caught,
      said.missed,
      said['too-wide'],
      said['not-checkable'],
    ],
    checkedCommit: HEAD,
    changesConfig,
  };
};

// ---- The driver ----

const COMMITS: Readonly<
  Record<Checked['on'], { repository: string; commit: string } | null>
> = {
  'the head': { repository: 'acme/api', commit: HEAD },
  'the head, its repository named in capitals': {
    repository: 'Acme/API',
    commit: HEAD,
  },
  'an older commit': { repository: 'acme/api', commit: OLDER },
  'the head of another repository': { repository: 'acme/web', commit: HEAD },
  'uncommitted changes': null,
};

const checkOf = ({ on, outcomes }: Checked): HistoryCheck => {
  const commit = COMMITS[on];

  return HistoryCheck.of({
    command: 'npm run lint',
    at: new Date('2026-12-24T10:00:00.000Z'),
    results: outcomes.map((outcome, at) => ({
      correctionId: CorrectionId.of(`correction_${at}`),
      outcome,
      paths: [],
      pathsOmitted: 0,
    })),
    commits: commit ? [commit] : [],
  });
};

const saidOf = ({ source, checked, changesConfig }: Fix): FixProof =>
  fixProofOf({
    source,
    check: checked && checkOf(checked),
    repository: 'acme/api',
    head: HEAD,
    changesConfig,
  });

const wordsOf = ({ source, checked, changesConfig }: Fix): string =>
  `${source}, ${checked ? `${checked.outcomes.join(' and ')} on ${checked.on}` : 'no check'}${changesConfig ? ', changes the config' : ''}`;

oracleProperty({
  id: 'maintenance-fix-proofs',
  law: {
    statement:
      'A fix of a pattern of corrections is proved only by a check that ran on the very head of its pull request, in that repository, caught at least one correction, and neither missed one nor flagged corrected code. A missed correction outweighs flagged corrected code. A check on another commit, on another repository or on uncommitted changes is no check, and fails the fix as none at all does. One that could try no correction is neither a pass nor a failure, nor is a fix of a pattern of usage, which only later runs can show. Spotlight tells an earlier verdict from a new one by what it found, on which commit, and whether the fix changes the station’s config.',
    authority:
      "fix-proof.spec.ts: 'passes only a check on the head that caught a correction and missed none', 'fails a check on the head that missed a correction, even when it caught others', 'fails a check on the head that flags the corrected code too', 'never passes a check that could check nothing', 'fails a head that no check ran on: none at all, another commit, or uncommitted changes', 'says that a usage pattern is shown by its detector after the merge, never as a pass before it' and 'tells verdicts apart by kind, tally and commit'.",
    limits:
      'At most two corrections checked, and a check on one repository. An earlier verdict has at most one. The words of the verdict are in fix-proof.spec.ts, and when Spotlight posts it in fix-proofs.service.spec.ts.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/fix-proof.ts#conclusionOf',
    'src/contexts/maintenance/domain/services/fix-proof.ts#fixProofOf',
    'src/contexts/maintenance/domain/services/fix-proof.ts#fromCheck',
    'src/contexts/maintenance/domain/services/fix-proof.ts#sameFixProof',
    'src/contexts/maintenance/domain/services/fix-proof.ts#sameTally',
    'src/contexts/maintenance/domain/value-objects/history-check.ts#HistoryCheck.commitIn',
  ],
  histories: HISTORIES,
  label: ({ fix, earlier }) =>
    `${wordsOf(fix)}; before it: ${wordsOf(earlier)}`,
  model: ({ fix, earlier }) => ({
    proof: proofOf(fix),
    unchanged:
      JSON.stringify(proofOf(fix)) === JSON.stringify(proofOf(earlier)),
  }),
  driver: noting(({ fix, earlier }, observe) => {
    const proof = saidOf(fix);
    const { tally } = proof;

    observe('proof', {
      kind: proof.kind,
      onGitHub: conclusionOf(proof.kind),
      counted: tally && [
        tally.caught,
        tally.missed,
        tally.tooWide,
        tally.notCheckable,
      ],
      checkedCommit: proof.checkedCommit,
      changesConfig: proof.changesConfig,
    });
    observe('unchanged', [
      sameFixProof(proof, saidOf(earlier)),
      sameFixProof(saidOf(earlier), proof),
    ]);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'proof',
      'proved only by a check on the head',
      seen(observations, 'proof'),
      expected.proof,
    ) ??
    differs(
      'unchanged',
      'whether the verdict changed',
      seen(observations, 'unchanged'),
      [expected.unchanged, expected.unchanged],
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'a fix without a check is proved',
      law: 'proved only by a check on the head',
      history: { enumerated: 0 },
      corrupt: saying('proof', { kind: 'proved' }),
    },
    {
      name: 'the same verdict reads as another',
      law: 'whether the verdict changed',
      history: { enumerated: 0 },
      corrupt: saying('unchanged', [false, false]),
    },
  ],
});
