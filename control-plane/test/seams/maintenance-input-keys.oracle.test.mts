// Whether two calls count as the same call repeated.
//
//   cat /tmp/x1 and cat /tmp/x2  // → the same
//   kill 48211 and kill 50377    // → two calls
import { inputKeyOf } from '@maintenance/domain/services/call-input-keys';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const LONGEST_KEY = 300;
const LONG = 'x'.repeat(LONGEST_KEY);

// Each command, and what it asks for: two commands that ask for the same are one call repeated.
const COMMANDS = {
  'npm test': 'tests',
  '  npm   test\n': 'tests',
  'npm test -- sum': 'the test of sum',
  'gh run list --created 2026-11-29T10:00:00Z': 'runs since a time',
  'gh run list --created 2099-01-02T23:59:59.120Z': 'runs since a time',
  'tail log # at 10:01:02': 'the log at a time',
  'tail log # at 9:59:44.5': 'the log at a time',
  'cat /tmp/x1': 'a numbered temp file',
  'cat /tmp/tmp.XyZ_987': 'a numbered temp file',
  'cat /private/tmp/7': 'a numbered temp file',
  'cat /var/tmp/a-12': 'a numbered temp file',
  'cat /var/folders/x1/abc_9/T/v-91': 'a numbered temp file',
  'cat /tmp/x1/out.log': 'out.log in a numbered temp folder',
  'cat /tmp/tmp.AbC987/out.log': 'out.log in a numbered temp folder',
  'cat /tmp/x1/err.log': 'err.log in a numbered temp folder',
  'cat /tmp/out.log': 'the temp file out.log',
  'cat /tmp/err.log': 'the temp file err.log',
  'cat src/a.ts': 'a.ts',
  'kill 0': 'process 0',
  'kill 48211': 'process 48211',
  'kill 50377': 'process 50377',
  'git show 3f2a9c1e': 'commit 3f2a9c1e',
  'git show a79555f28': 'commit a79555f28',
  'git log --since 2026-11-29': 'commits since that day',
  'git log --since 2026-11-30': 'commits since the next day',
  [`echo ${LONG} a`]: 'a long text ending in a',
  [`echo ${LONG} b`]: 'a long text ending in b',
  '': 'nothing',
} as const satisfies Record<string, string>;

const TEXTS = Object.keys(COMMANDS);
const askedBy: Readonly<Record<string, string>> = COMMANDS;

// Raw: the input is the command itself. The others are JSON with the command in it.
const FORMS = {
  raw: (command: string) => command,
  json: (command: string) => JSON.stringify({ command, timeout: 60 }),
  'json, other order': (command: string) =>
    JSON.stringify({ timeout: 60, command }, null, 2),
  'json, described': (command: string) =>
    JSON.stringify({ command, description: 'Look', timeout: 60 }),
  'json, longer timeout': (command: string) =>
    JSON.stringify({ command, timeout: 600 }),
  'json, no timeout': (command: string) =>
    JSON.stringify({ command, timeout: null }),
  'json, nested': (command: string) =>
    JSON.stringify({ steps: [{ description: 'Look', run: command }] }),
  'json, nested, other words': (command: string) =>
    JSON.stringify({ steps: [{ run: command, description: 'Again' }] }),
} as const;

type Form = keyof typeof FORMS;

const FORM_NAMES = [
  'raw',
  'json',
  'json, other order',
  'json, described',
  'json, longer timeout',
  'json, no timeout',
  'json, nested',
  'json, nested, other words',
] as const satisfies readonly Form[];

// What the form says besides the command. Only a shell call has a description beside its command that says nothing.
const formOf = (form: Form, shell: boolean): string =>
  form === 'json' ||
  form === 'json, other order' ||
  (form === 'json, described' && shell)
    ? 'json'
    : form;

const PAIRS = TEXTS.flatMap((first) =>
  TEXTS.map((second) => ({ first, second })),
);

oracleProperty({
  id: 'maintenance-input-keys',
  law: {
    statement:
      'Two calls have one key exactly when they differ only in spaces, a time, a numbered temp path, the order of fields or what describes a shell command. A key is never longer than 300 characters, an input that was cut has none, and a call without an input has that of an empty one.',
    authority:
      "call-input-keys.spec.ts: 'joins inputs that differ only in timestamps, times of day or numbered temp paths', 'joins JSON inputs that differ only in key order', 'leaves out the description of a shell call only', 'keeps different reads apart: other files, offsets, commits, run ids, uuids and numbers' and 'gives an input cut at the trail limit no key, so it joins no other call'; the last also expects the empty key for a call without an input.",
    limits:
      'Two long inputs are told apart by a hash of 32 bits, which can clash.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/call-input-keys.ts#inputKeyOf',
    'src/contexts/maintenance/domain/services/call-input-keys.ts#canonical',
    'src/contexts/maintenance/domain/services/call-input-keys.ts#steadied',
    'src/contexts/maintenance/domain/services/call-input-keys.ts#within',
    'src/contexts/maintenance/domain/services/call-input-keys.ts#parsedOf',
  ],
  histories: [
    // Every two commands in one form, and one command in every two forms.
    ...PAIRS.flatMap(({ first, second }) =>
      (['raw', 'json', 'json, nested'] as const).map((form) => ({
        first,
        second,
        forms: [form, form] as const,
        shell: true,
      })),
    ),
    ...['npm test', 'cat /tmp/x1'].flatMap((command) =>
      FORM_NAMES.flatMap((one) =>
        FORM_NAMES.flatMap((other) =>
          [true, false].map((shell) => ({
            first: command,
            second: command,
            forms: [one, other] as const,
            shell,
          })),
        ),
      ),
    ),
  ],
  label: ({ first, second, forms, shell }) =>
    `${forms[0]} ${first.trim().slice(0, 50)} / ${forms[1]} ${second.trim().slice(0, 50)}${second.endsWith('b') ? ' b' : ''}${shell ? '' : ', no shell'}`,
  resolve: (history) => history,
  model: ({ first, second, forms, shell }) =>
    askedBy[first] === askedBy[second] &&
    formOf(forms[0], shell) === formOf(forms[1], shell),
  driver: noting(({ first, second, forms, shell }, observe) => {
    const keyOf = (form: Form, command: string, inputCut = false) =>
      inputKeyOf({ input: FORMS[form](command), inputCut, shell });
    const keys = [keyOf(forms[0], first), keyOf(forms[1], second)];

    observe('same', keys[0] === keys[1]);
    observe(
      'within the limit',
      keys.every((each) => each !== null && each.length <= LONGEST_KEY),
    );
    observe('no input', [
      inputKeyOf({ input: null, inputCut: false, shell }),
      keyOf('raw', ''),
    ]);
    observe('cut', keyOf(forms[0], first, true));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('cut', 'no key once cut', seen(observations, 'cut'), null) ??
    differs(
      'no input',
      'no input as an empty one',
      seen(observations, 'no input'),
      ['', ''],
    ) ??
    differs(
      'within the limit',
      'within its limit',
      seen(observations, 'within the limit'),
      true,
    ) ??
    differs(
      'same',
      'one key for one call repeated',
      seen(observations, 'same'),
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
      name: 'a cut input has a key',
      law: 'no key once cut',
      history: { enumerated: 0 },
      corrupt: saying('cut', 'npm test'),
    },
    {
      name: 'no input has a key of its own',
      law: 'no input as an empty one',
      history: { enumerated: 0 },
      corrupt: saying('no input', ['none', '']),
    },
    {
      name: 'a key is too long',
      law: 'within its limit',
      history: { enumerated: 0 },
      corrupt: saying('within the limit', false),
    },
    {
      name: 'the same call has two keys',
      law: 'one key for one call repeated',
      history: { enumerated: 0 },
      corrupt: saying('same', false),
    },
  ],
});
