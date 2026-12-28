// What Spotlight says under a hand-over note that claims its checks pass, held against the commands the run journalled.
//
//   npm test passes, then a file is edited         // → changed files after its last test command
//   npm test passes, then an edit is refused       // → nothing: no file changed
//   npm test | tail -8                             // → the pipe hides whether it failed
import type { RunJournal } from '@runs/application/contracts/run-journal.contract';
import { runJournalReadings } from '@runs/application/ports/run-journal-readings.fake-spec';
import { JournalBuilder } from '@runs/infrastructure/journal/journal-builder';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import type { RunJournalReaderPort } from '@work/application/ports/run-journal-reader.port';
import { ClaimEvidence } from '@work/application/services/claim-evidence.service';
import { opened } from '@work/domain/aggregates/delivery-tasks.fake-spec';
import { Handover } from '@work/domain/value-objects/handover.vo';

import { noting, saying, seen, sequences } from './histories';

const CHECKS = ['tests', 'typecheck'] as const;

type Check = (typeof CHECKS)[number];

type Shown =
  | 'passing'
  | {
      readonly why: 'failed' | 'step-failed' | 'end-unseen';
      readonly command: string;
    }
  | {
      readonly why: 'unseen';
      readonly command: string;
      readonly hiddenBy: {
        readonly by: 'pipe' | 'or';
        readonly command: string;
      };
    };

interface Tool {
  readonly does: 'execute' | 'edit' | 'delete' | 'read';
  readonly command?: string;
  readonly prints?: string;
  // Spotlight sees no end of one without, as when its runner is lost.
  readonly ends?: 'completed' | 'failed';
  // Nothing says that it is under way.
  readonly waits?: true;
  readonly file?: string;
  // What it shows of each check it runs, and whether it leaves other files behind.
  readonly shows?: Partial<Readonly<Record<Check, Shown>>>;
  readonly changes?: true;
  // The check's own command, where the step runs more than that.
  readonly check?: Partial<Readonly<Record<Check, string>>>;
}

const ESCAPE = String.fromCharCode(27);

const green = (text: string): string => `${ESCAPE}[32m${text}${ESCAPE}[39m`;
const red = (text: string): string => `${ESCAPE}[31m${text}${ESCAPE}[39m`;

const TOOLS = {
  'npm test passes': {
    does: 'execute',
    command: 'npm test',
    prints: '      Tests  3 passed (3)',
    ends: 'completed',
    shows: { tests: 'passing' },
  },
  'npm test shows a failure': {
    does: 'execute',
    command: 'npm test; echo ended',
    prints: '      Tests  1 failed | 2 passed (3)\nended',
    check: { tests: 'npm test' },
    ends: 'completed',
    shows: { tests: { why: 'failed', command: 'npm test' } },
  },
  'npm test fails and says nothing': {
    does: 'execute',
    command: 'npm test',
    ends: 'failed',
    shows: { tests: { why: 'step-failed', command: 'npm test' } },
  },
  'npm test goes into tail': {
    does: 'execute',
    command: 'npm test 2>&1 | tail -2',
    prints: ' Test Files  1 passed (1)\n      Tests  3 passed (3)',
    check: { tests: 'npm test' },
    ends: 'completed',
    shows: {
      tests: {
        why: 'unseen',
        command: 'npm test',
        hiddenBy: { by: 'pipe', command: 'tail' },
      },
    },
  },
  'npm test is not seen to end': {
    does: 'execute',
    command: 'npm test',
    prints: ' RUN  v5.1.2 /workspace/api',
    shows: { tests: { why: 'end-unseen', command: 'npm test' } },
  },
  'npm test goes into tail and is not seen to end': {
    does: 'execute',
    command: 'npm test 2>&1 | tail -2',
    prints: '      Tests  3 passed (3)',
    check: { tests: 'npm test' },
    shows: { tests: { why: 'end-unseen', command: 'npm test' } },
  },
  'vitest shows its summary and is not seen to end': {
    does: 'execute',
    command: 'npx vitest run',
    prints: '      Tests  3 passed (3)',
    shows: { tests: 'passing' },
  },
  // The hand-over runs only once the tests passed.
  'npm test and then a hand-over are not seen to end': {
    does: 'execute',
    command: 'npm test && spotlight handover --next review',
    check: { tests: 'npm test' },
    shows: { tests: 'passing' },
  },
  'npm test passes, or the step exits': {
    does: 'execute',
    command: 'npm test || exit 1',
    check: { tests: 'npm test' },
    ends: 'completed',
    shows: { tests: 'passing' },
  },
  'tsc is not seen to end': {
    does: 'execute',
    waits: true,
    command: 'npx tsc --noEmit',
    shows: { typecheck: { why: 'end-unseen', command: 'npx tsc --noEmit' } },
  },
  'npm test goes into tee, and that into tail': {
    does: 'execute',
    command: 'npm test 2>&1 | tee t.log | tail -3',
    prints: ' Test Files  1 passed (1)\n      Tests  3 passed (3)',
    check: { tests: 'npm test' },
    ends: 'completed',
    shows: {
      tests: {
        why: 'unseen',
        command: 'npm test',
        hiddenBy: { by: 'pipe', command: 'tail' },
      },
    },
  },
  'npm test under pipefail has its status swallowed': {
    does: 'execute',
    command: 'set -o pipefail; npm test | tail -2 || true',
    prints: ' Test Files  1 passed (1)\n      Tests  3 passed (3)',
    check: { tests: 'npm test' },
    ends: 'completed',
    shows: {
      tests: {
        why: 'unseen',
        command: 'npm test',
        hiddenBy: { by: 'or', command: '|| true' },
      },
    },
  },
  'npm test shows a failure and is not seen to end': {
    does: 'execute',
    command: 'npm test',
    prints: '      Tests  1 failed | 2 passed (3)',
    shows: { tests: { why: 'failed', command: 'npm test' } },
  },
  'a shell with pipefail runs npm test into tail': {
    does: 'execute',
    command: 'bash -eo pipefail -c "npm test | tail -2"',
    prints: ' Test Files  1 passed (1)\n      Tests  3 passed (3)',
    check: { tests: 'npm test' },
    ends: 'completed',
    shows: { tests: 'passing' },
  },
  'npm test goes into tail, and that into head': {
    does: 'execute',
    command: 'npm test | tail -2 | head -1',
    prints: ' Test Files  1 passed (1)',
    check: { tests: 'npm test' },
    ends: 'completed',
    shows: {
      tests: {
        why: 'unseen',
        command: 'npm test',
        hiddenBy: { by: 'pipe', command: 'tail' },
      },
    },
  },
  'npm test or a colon': {
    does: 'execute',
    command: 'npm test || :',
    check: { tests: 'npm test' },
    ends: 'completed',
    shows: {
      tests: {
        why: 'unseen',
        command: 'npm test',
        hiddenBy: { by: 'or', command: '|| :' },
      },
    },
  },
  'a shell runs npm test, or true': {
    does: 'execute',
    command: 'bash -c "npm test" || true',
    check: { tests: 'npm test' },
    ends: 'completed',
    shows: {
      tests: {
        why: 'unseen',
        command: 'npm test',
        hiddenBy: { by: 'or', command: '|| true' },
      },
    },
  },
  // Not judged by its status, which is that of `true`; it is no `||`.
  'npm test, and then true': {
    does: 'execute',
    command: 'npm test; true',
    check: { tests: 'npm test' },
    ends: 'completed',
    shows: { tests: 'passing' },
  },
  'tsc watches and finds nothing': {
    does: 'execute',
    command: 'npx tsc --watch',
    prints: '[09:12:26] Found 0 errors. Watching for file changes.',
    shows: { typecheck: 'passing' },
  },
  'npm test goes into tee': {
    does: 'execute',
    command: 'npm test 2>&1 | tee t.log',
    prints: '      Tests  3 passed (3)',
    check: { tests: 'npm test' },
    ends: 'completed',
    shows: { tests: 'passing' },
  },
  'vitest in colour goes into tail': {
    does: 'execute',
    command: 'timeout -k 5 300 npx vitest run | tail -2',
    prints: `${green(' Test Files')}  1 passed (1)\n${green('      Tests ')} ${green('3 passed')} (3)`,
    check: { tests: 'timeout -k 5 300 npx vitest run' },
    ends: 'completed',
    shows: { tests: 'passing' },
  },
  'mocha fails in colour, into tail': {
    does: 'execute',
    command: 'npx mocha | tail -5',
    prints: `  5 passing (9ms)\n${red('  1 failing')}`,
    check: { tests: 'npx mocha' },
    ends: 'completed',
    shows: { tests: { why: 'failed', command: 'npx mocha' } },
  },
  'jest loses a suite in colour, into tail': {
    does: 'execute',
    command: 'npx jest | tail -5',
    prints: `Test Suites: ${red('1 failed')}, 1 total\nTests:       3 passed, 3 total`,
    check: { tests: 'npx jest' },
    ends: 'completed',
    shows: { tests: { why: 'failed', command: 'npx jest' } },
  },
  'vitest has an error in colour, into tail': {
    does: 'execute',
    command: 'npx vitest run | tail -5',
    prints: `      Tests  3 passed (3)\n${red('     Errors ')} ${red('1 error')}`,
    check: { tests: 'npx vitest run' },
    ends: 'completed',
    shows: { tests: { why: 'failed', command: 'npx vitest run' } },
  },
  'pytest has an error in colour, into tail': {
    does: 'execute',
    command: 'pytest | tail -5',
    prints: `${red('=== ')}3 passed, ${red('1 error')} in 0.1s ${red('===')}`,
    check: { tests: 'pytest' },
    ends: 'completed',
    shows: { tests: { why: 'failed', command: 'pytest' } },
  },
  'tsc finds nothing': {
    does: 'execute',
    command: 'npx tsc --noEmit',
    ends: 'completed',
    shows: { typecheck: 'passing' },
  },
  'tsc finds an error': {
    does: 'execute',
    command: 'npx tsc --noEmit',
    prints: 'src/a.ts(3,5): error TS2322: Type mismatch.',
    ends: 'failed',
    shows: { typecheck: { why: 'failed', command: 'npx tsc --noEmit' } },
  },
  'the typecheck and npm test pass': {
    does: 'execute',
    command: 'npm run typecheck && npm test',
    prints: '      Tests  3 passed (3)',
    check: { tests: 'npm test', typecheck: 'npm run typecheck' },
    ends: 'completed',
    shows: { tests: 'passing', typecheck: 'passing' },
  },
  'a file is edited': {
    does: 'edit',
    file: 'src/a.ts',
    ends: 'completed',
    changes: true,
  },
  'an edit fails': { does: 'edit', file: 'src/a.ts', ends: 'failed' },
  'a file is deleted': { does: 'delete', ends: 'completed', changes: true },
  'a file is read': {
    does: 'read',
    prints: 'Run npm test.',
    ends: 'completed',
  },
  'the hand-over quotes npm test': {
    does: 'execute',
    command: 'spotlight handover --next review --note "`npm test` passes."',
    ends: 'completed',
  },
} as const satisfies Record<string, Tool>;

type Name = keyof typeof TOOLS;

const NAMES: readonly Name[] = [
  'npm test passes',
  'npm test shows a failure',
  'npm test fails and says nothing',
  'npm test goes into tail',
  'npm test is not seen to end',
  'npm test goes into tail and is not seen to end',
  'vitest shows its summary and is not seen to end',
  'npm test and then a hand-over are not seen to end',
  'npm test passes, or the step exits',
  'tsc is not seen to end',
  'npm test goes into tee, and that into tail',
  'npm test under pipefail has its status swallowed',
  'npm test shows a failure and is not seen to end',
  'npm test goes into tee',
  'vitest in colour goes into tail',
  'mocha fails in colour, into tail',
  'jest loses a suite in colour, into tail',
  'vitest has an error in colour, into tail',
  'pytest has an error in colour, into tail',
  'tsc finds nothing',
  'tsc finds an error',
  'the typecheck and npm test pass',
  'a file is edited',
  'an edit fails',
  'a file is deleted',
  'a file is read',
  'the hand-over quotes npm test',
];

// Other ways to write a command, each on its own and before or after one of the others.
const WRITTEN: readonly Name[] = [
  'a shell with pipefail runs npm test into tail',
  'npm test goes into tail, and that into head',
  'npm test or a colon',
  'a shell runs npm test, or true',
  'npm test, and then true',
  'tsc watches and finds nothing',
];

const toolOf = (name: Name): Tool => TOOLS[name];

const NOTES = {
  'tests and typecheck': {
    says: '`npm run typecheck` and `npm test` pass.',
    claims: ['tests', 'typecheck'],
  },
  'only that tests pass': { says: 'All tests pass.', claims: ['tests'] },
  'nothing yet': {
    says: 'Merge it once the tests pass. The typecheck should pass. Do the tests pass?',
    claims: [],
  },
  'a hope before a claim': {
    says: 'It returns 404 if the user is missing, and all tests pass.',
    claims: ['tests'],
  },
  'a crash before a claim': {
    says: 'Fixed the bug where a retry would crash, and the tests pass.',
    claims: ['tests'],
  },
  'a fix before a claim': {
    says: 'Once I fixed the import, all tests passed.',
    claims: ['tests'],
  },
  'why it ran them': {
    says: 'I ran them to make sure: all tests pass.',
    claims: ['tests'],
  },
  'what it does next': {
    says: 'I will hand over now: tests pass.',
    claims: ['tests'],
  },
  'a claim before a hope': {
    says: 'All tests pass, and the typecheck and lint should pass too.',
    claims: ['tests'],
  },
  'a link with a question mark': {
    says: 'The tests and the typecheck pass, see https://acme.dev/runs?id=7 for more.',
    claims: ['tests', 'typecheck'],
  },
  'a claim before a question': {
    says: 'All tests pass, should I merge?',
    claims: ['tests'],
  },
  'a hope for two': {
    says: 'Merge it once lint and the tests pass. The typecheck and the tests should pass.',
    claims: [],
  },
} as const satisfies Record<
  string,
  { readonly says: string; readonly claims: readonly Check[] }
>;

const NOTE_NAMES = [
  'tests and typecheck',
  'only that tests pass',
  'nothing yet',
] as const;

// A hope beside a claim, for this or for something else.
const HOPING_NOTES = [
  'a hope before a claim',
  'a crash before a claim',
  'a fix before a claim',
  'why it ran them',
  'what it does next',
  'a claim before a hope',
  'a link with a question mark',
  'a claim before a question',
  'a hope for two',
] as const;

// How the harness and the runner tell the same steps.
const TOLD = {
  // A command's output comes before its end, and its title is the command.
  'by ACP 2': { output: 'before', quoted: false, twice: false, runners: 'one' },
  // Its output comes after its end, and its title is quoted, and its input is cut short.
  'by ACP 1': { output: 'after', quoted: true, twice: false, runners: 'one' },
  'with every event twice': {
    output: 'before',
    quoted: false,
    twice: true,
    runners: 'one',
  },
  // Each runner is lost after its step, the first before any, and the attempts are read in no order.
  'by a new runner for each step': {
    output: 'before',
    quoted: false,
    twice: false,
    runners: 'many',
  },
} as const;

type Told = keyof typeof TOLD;

const WAYS = [
  'by ACP 2',
  'by ACP 1',
  'with every event twice',
  'by a new runner for each step',
] as const satisfies readonly Told[];

interface Event {
  readonly type: string;
  readonly data: unknown;
}

const eventsOf = (tool: Tool, id: string, told: Told): readonly Event[] => {
  const { output, quoted } = TOLD[told];
  const command = tool.command;
  const title = command ?? `${tool.does} ${tool.file ?? 'src/b.ts'}`;
  const call = {
    id,
    kind: tool.does,
    title: quoted && command !== undefined ? `\`${command}\`` : title,
    input:
      command === undefined
        ? { path: tool.file }
        : { command: quoted ? `${command.slice(0, 5)}…` : command },
  };
  const changed = (status: string, more: object = {}): Event => ({
    type: 'tool.changed',
    data: { ...call, status, ...more },
  });
  const printed: readonly Event[] =
    tool.prints === undefined
      ? []
      : [
          {
            type: 'tool.output',
            data: {
              id,
              text: quoted
                ? `\`\`\`console\n${tool.prints}\n\`\`\``
                : tool.prints,
              replace: true,
            },
          },
        ];
  const ended =
    tool.ends === undefined
      ? []
      : [
          changed(
            tool.ends,
            tool.file === undefined
              ? {}
              : {
                  files: [{ path: tool.file, operation: 'update', after: 'b' }],
                },
          ),
        ];

  return [
    changed('pending'),
    ...(tool.waits ? [] : [changed('in_progress')]),
    ...(output === 'before' ? [...printed, ...ended] : [...ended, ...printed]),
  ];
};

const CONNECTED: Event = {
  type: 'harness.connected',
  data: { protocol: 'acp/2', events: 1, session: 'session_1', reports: {} },
};

const journalOf = (attempt: number, events: readonly Event[]): RunJournal => {
  const builder = new JournalBuilder();

  [CONNECTED, ...events].forEach(({ type, data }, second) => {
    builder.take({
      type,
      at: new Date(Date.UTC(2026, 11, 26, 9, attempt, second)),
      message: null,
      data: Buffer.from(JSON.stringify(data)).toString('base64'),
    });
  });

  return partial<RunJournal>({ attempt, steps: builder.steps() });
};

const journalsOf = (names: readonly Name[], told: Told): RunJournal[] => {
  const { twice, runners } = TOLD[told];
  const steps = names.map((name, at) =>
    eventsOf(toolOf(name), `call_${at}`, told).flatMap((event) =>
      twice ? [event, event] : [event],
    ),
  );

  return runners === 'one'
    ? [journalOf(1, steps.flat())]
    : [[], ...steps].map((events, at) => journalOf(at + 1, events)).reverse();
};

const TASK = opened('implementation');
const RUN = RunId.of('run_1');

oracleProperty({
  id: 'work-claimed-checks',
  law: {
    statement:
      'Under a hand-over note that says its tests or its typecheck pass, Spotlight says what the run’s own commands do not show: that it ran no such command, changed files after the last one, that the last one failed, that it did not see the last one end or show its result, or that a pipe or `|| true` hid its status while the output cannot show the result either. One it did not see end proves nothing new: where no file changed since the one before it, that one counts, so nothing is said if it passed, and it is named if it failed. An edit that failed changed no file. The same steps give the same answer whichever harness told them, however often, and from however many runners. A note that only hopes for a pass or asks for one says none, and one that hopes for something else beside its claim still says it.',
    authority:
      "claimed-checks.ts, at unbackedClaims: 'The checks a note claims pass that the run's own commands do not show passing: it never ran one, changed files after the last, the last failed, Spotlight did not see it end, or its status went into a pipe that hides a failure', and at shownAnyway: 'either everything that names a failure reached it, or a runner that ends with one summary showed that summary'. claimed-checks.spec.ts: 'finds a pass the run’s commands back', 'takes only the last run, so a later pass backs the claim', 'does not take a command quoted in the hand-over itself', 'says where a pipe or `|| true` hid whether the last run failed', 'goes by the run before one it did not see end, while the files are the same', 'trusts a pipe into a command that passes the whole output on', 'recognises tests run through package runners, wrappers and an inline shell' 'claims nothing from words that only look like a pass, or from checks run elsewhere' and 'reads a claim beside a hope for something else'. journal-builder.ts keeps the change of an edit only once it completed.",
    limits:
      'At most two steps with three notes and every way they are told, or with the notes that hope as ACP 2 tells them, or three with a note that claims both. A hope at a list with commas, as in “once lint, the typecheck and the tests pass”, is read as a claim. Which commands are checks, which lines name a failure and which status a run printed are in claimed-checks.spec.ts. Not judged, because Spotlight says nothing there though the result was not shown: a check whose command ran something else after it, as in `npm test; true`, a check that went on in the background, one that sent its output to a file, an output the journal cut, and a failure in an output that the harness gave as an object. Not judged either: an edit that never ended, what a shell command or a subagent did, and steps that ran side by side.',
  },
  owns: [
    'src/contexts/work/domain/services/claimed-checks.ts#unbackedClaims',
    'src/contexts/work/domain/services/claimed-checks.ts#claimedChecksIn',
    'src/contexts/work/domain/services/claimed-checks.ts#lastCheckIn',
    'src/contexts/work/domain/services/claimed-checks.ts#unbackedOf',
    'src/contexts/work/domain/services/claimed-checks.ts#shownAnyway',
    'src/contexts/work/application/services/claim-evidence.service.ts#ClaimEvidence.checksIn',
  ],
  histories: [
    ...sequences(NAMES, 2).flatMap((names) =>
      NOTE_NAMES.flatMap((note) => WAYS.map((told) => ({ names, note, told }))),
    ),
    ...sequences(NAMES, 2).flatMap((names) =>
      HOPING_NOTES.map((note) => ({ names, note, told: 'by ACP 2' as const })),
    ),
    ...sequences(
      NAMES.filter((name) => !name.includes('in colour')),
      3,
    )
      .filter((names) => names.length === 3)
      .map((names) => ({
        names,
        note: 'tests and typecheck' as const,
        told: 'by ACP 2' as const,
      })),
    ...WRITTEN.flatMap((name) => [
      [name],
      ...NAMES.flatMap((other) => [
        [name, other],
        [other, name],
      ]),
    ]).map((names) => ({
      names,
      note: 'tests and typecheck' as const,
      told: 'by ACP 2' as const,
    })),
  ],
  label: ({ names, note, told }) =>
    `${names.join(', then ') || 'nothing'}, told ${told}; the note claims ${note}`,
  resolve: (history) => history,
  model: ({ names, note }) =>
    NOTES[note].claims.flatMap((claim: Check): readonly object[] => {
      const ran: { tool: Tool; shown: Shown; changedSince: boolean }[] = [];

      for (const tool of names.map(toolOf)) {
        const shown = tool.shows?.[claim];

        if (shown !== undefined) {
          ran.push({ tool, shown, changedSince: false });
        } else if (tool.changes === true) {
          ran.forEach((each) => {
            each.changedSince = true;
          });
        }
      }

      const latest = ran.reverse();

      if (latest.length === 0) {
        return [{ claim, why: 'not-run' }];
      }

      const last = latest[0];

      if (last.changedSince) {
        const command = last.tool.check?.[claim] ?? last.tool.command;

        return [{ claim, why: 'changed-after', command }];
      }
      if (last.shown === 'passing') {
        return [];
      }
      if (last.shown.why !== 'end-unseen') {
        return [{ claim, ...last.shown }];
      }

      const known = latest.find(
        ({ shown }) => shown === 'passing' || shown.why !== 'end-unseen',
      );
      const counts = known?.changedSince === false ? known.shown : null;

      if (counts === 'passing') {
        return [];
      }

      const failed =
        counts?.why === 'failed' || counts?.why === 'step-failed'
          ? counts.command
          : null;

      return [{ claim, ...last.shown, failedBefore: failed }];
    }),
  driver: noting(async ({ names, note, told }, observe) => {
    const evidence = new ClaimEvidence(
      partial<RunJournalReaderPort>({
        attemptsOfRun: async (id) =>
          id.equals(RUN) ? journalsOf(names, told) : [],
      }),
      runJournalReadings(),
    );

    observe(
      'unbacked',
      await evidence.unbackedIn(
        RUN,
        Handover.of({ next: 'code-review', note: NOTES[note].says }),
        TASK,
        null,
      ),
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'unbacked',
      'only what the run’s commands do not show',
      seen(observations, 'unbacked'),
      expected,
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
      name: 'nothing is said of a check that never ran',
      law: 'only what the run’s commands do not show',
      history: { enumerated: 0 },
      corrupt: saying('unbacked', []),
    },
  ],
});
