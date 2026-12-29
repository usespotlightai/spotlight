import type {
  ChangeStackResponseDto,
  DiffFileResponseDto,
  DiffHunkResponseDto,
  StackLayerResponseDto,
} from '@/lib/api';
import type { StackWait } from '@/lib/stack-wait';
import { INVITATIONS } from '@/test/fixtures/change-stack';

const hunk = (
  id: string,
  at: number,
  lines: readonly string[],
): DiffHunkResponseDto => {
  const oldLines = lines.filter((line) => /^[- ]/.test(line)).length;
  const newLines = lines.filter((line) => /^[+ ]/.test(line)).length;

  return {
    id,
    oldStart: oldLines === 0 ? 0 : at,
    oldLines,
    newStart: newLines === 0 ? 0 : at,
    newLines,
    patch: [
      `@@ -${oldLines === 0 ? 0 : at},${oldLines} +${newLines === 0 ? 0 : at},${newLines} @@`,
      ...lines,
    ].join('\n'),
  };
};

const withoutLines = (id: string): DiffHunkResponseDto => ({
  id,
  oldStart: 0,
  oldLines: 0,
  newStart: 0,
  newLines: 0,
  patch: '',
});

const file = (
  path: string,
  hunks: DiffHunkResponseDto[],
  more: Partial<DiffFileResponseDto> = {},
): DiffFileResponseDto => ({
  path,
  previousPath: null,
  status: 'modified',
  binary: false,
  hunks,
  ...more,
});

const layer = (
  id: string,
  title: string,
  hunks: readonly string[],
  more: Partial<StackLayerResponseDto> = {},
): StackLayerResponseDto => ({
  id,
  title,
  summary: `${title}.`,
  hunks: hunks.map((each) => ({ hunk: each })),
  notes: [],
  questions: [],
  revision: null,
  ...more,
});

const stackOf = (
  id: string,
  files: DiffFileResponseDto[],
  layers: StackLayerResponseDto[],
): ChangeStackResponseDto => ({
  ...INVITATIONS,
  id,
  repository: 'api',
  files,
  cohorts: [
    {
      id: 'c1',
      kind: 'change',
      title: 'The change',
      intent: 'What this change is for.',
      layers,
    },
  ],
});

const stepFile = (id: string, name: string) =>
  file(
    `src/checkout/${name}.ts`,
    [
      hunk(
        id,
        1,
        Array.from(
          { length: 60 },
          (_, at) => `+export const ${name}${at + 1} = ${at + 1};`,
        ),
      ),
    ],
    { status: 'added' },
  );

const REFUND_QUESTION = 'Who can start a refund?';

const refunds = (id: string, hunkId: string) =>
  layer(id, 'Refund a payment', [hunkId], {
    notes: [
      { path: 'src/checkout/refund.ts', note: 'Adds the refund constants.' },
    ],
    questions: [
      {
        id: `${id}.q1`,
        question: REFUND_QUESTION,
        hunks: [hunkId],
        answered: null,
      },
    ],
  });

export const CHECKOUT = stackOf(
  'stack_checkout',
  [
    stepFile('h1', 'cart'),
    stepFile('h2', 'payment'),
    stepFile('h3', 'receipt'),
    stepFile('h4', 'refund'),
    stepFile('h5', 'report'),
  ],
  [
    layer('c1.l1', 'Count the cart', ['h1']),
    layer('c1.l2', 'Take a payment', ['h2']),
    layer('c1.l3', 'Send a receipt', ['h3']),
    refunds('c1.l4', 'h4'),
    layer('c1.l5', 'Report the day', ['h5']),
  ],
);

export const CHECKOUT_REPLACED = stackOf(
  'stack_checkout_newer',
  [
    stepFile('h1', 'address'),
    stepFile('h2', 'cart'),
    stepFile('h3', 'payment'),
    stepFile('h4', 'receipt'),
    stepFile('h5', 'refund'),
    stepFile('h6', 'report'),
  ],
  [
    layer('c1.l1', 'Read the address', ['h1']),
    layer('c1.l2', 'Count the cart', ['h2']),
    layer('c1.l3', 'Take a payment', ['h3']),
    layer('c1.l4', 'Send a receipt', ['h4']),
    refunds('c1.l5', 'h5'),
    layer('c1.l6', 'Report the day', ['h6']),
  ],
);

export const CHECKOUT_REDRAFTED: ChangeStackResponseDto = {
  ...CHECKOUT,
  cohorts: CHECKOUT.cohorts.map((cohort) => ({
    ...cohort,
    layers: [
      layer('c1.l1', 'Count the cart and take a payment', ['h1', 'h2']),
      layer('c1.l2', 'Send a receipt', ['h3']),
      refunds('c1.l3', 'h4'),
      layer('c1.l4', 'Report the day', ['h5']),
    ],
  })),
};

const undrafted = (
  id: string,
  more: Partial<ChangeStackResponseDto>,
): ChangeStackResponseDto => ({
  ...CHECKOUT_REPLACED,
  id,
  cohorts: [],
  state: 'generating',
  ...more,
});

const laterToday = (): string => {
  const at = new Date();
  at.setHours(23, 30, 0, 0);
  return at.toISOString();
};

export const stackWait = (
  reason: StackWait['reason'],
  over: Partial<StackWait> = {},
): StackWait => ({
  reason,
  until: null,
  stopsAt: null,
  quiet: null,
  image: null,
  harness: null,
  ...over,
});

export const CHECKOUT_FOR_A_POOL = undrafted('stack_checkout_newer', {
  waitsFor: stackWait('no-pool-has-room'),
});

export const CHECKOUT_FOR_ANOTHER_DRAFT = undrafted('stack_checkout_newer', {
  waitsFor: stackWait('shared-draft'),
});

export const CHECKOUT_FOR_ITS_NEXT_TRY = undrafted('stack_checkout_newer', {
  waitsFor: stackWait('next-try', { until: laterToday() }),
});

export const CHECKOUT_GENERATING = undrafted('stack_checkout_newer', {});

export const CHECKOUT_WAITING = undrafted('stack_checkout_newer', {
  waiting: 'Waiting for the usage limit to reset.',
  waitsFor: stackWait('usage-limit', { until: laterToday() }),
});

// The limit resets after Spotlight gives the stack up.
export const CHECKOUT_WAITING_IN_VAIN = undrafted('stack_checkout_newer', {
  waiting: 'Waiting for the usage limit to reset.',
  waitsFor: stackWait('usage-limit', { stopsAt: laterToday() }),
});

export const CHECKOUT_FAILED = undrafted('stack_checkout_newer', {
  state: 'failed',
  failure: 'The change is too large for one change stack.',
});

export const CHECKOUT_NOT_GENERATED = undrafted('stack_checkout_newer', {
  state: 'failed',
  failure: 'Spotlight didn’t get a usable draft.',
  canGenerateAgain: true,
});

export const CHECKOUT_REDRAFTING: ChangeStackResponseDto = {
  ...CHECKOUT,
  check: {
    command: 'npm test',
    status: 'checked',
    reason: null,
    whole: { step: 'whole', passed: true, output: '', durationMs: 4_200 },
    layers: [
      { step: 'c1.l1', passed: true, output: '', durationMs: 2_100 },
      { step: 'c1.l2', passed: false, output: '1 failed', durationMs: 1_900 },
    ],
  },
};

const LONG_FOLDERS = `control-plane/src/${'a-folder-with-a-name/'.repeat(6)}`;

const inLongFolders = (name: string): string =>
  `${LONG_FOLDERS}${'and-so-on-'.repeat(20).slice(0, 199 - LONG_FOLDERS.length - name.length)}/${name}`;

export const LONG_PATH = inLongFolders('the-end.ts');

const LONG_TITLE = 'Read the address of the buyer '
  .repeat(7)
  .slice(0, 200)
  .trim();

const ONE_LINE = [' const one = 1;', '-const two = 1;', '+const two = 2;'];

export const LONG_NAMES: ChangeStackResponseDto = {
  ...stackOf(
    'stack_long',
    [
      file(LONG_PATH, [hunk('h1', 1, ONE_LINE)]),
      file(inLongFolders('the-new-end.ts'), [hunk('h2', 1, ONE_LINE)], {
        previousPath: inLongFolders('the-old-end.ts'),
        status: 'renamed',
      }),
    ],
    [
      layer('c1.l1', LONG_TITLE, ['h1', 'h2'], {
        notes: [{ path: LONG_PATH, note: `See ${LONG_PATH}.` }],
      }),
      layer('c1.l2', 'x'.repeat(200), ['h2']),
    ],
  ),
};

const CRLF_LINES = [
  ' @echo off\r',
  '-set MODE=debug\r',
  '+set MODE=release\r',
  ' call build.cmd\r',
];

export const UNUSUAL_FILES = stackOf(
  'stack_unusual',
  [
    file('src/empty.ts', [withoutLines('h1')], { status: 'added' }),
    file('public/logo.png', [withoutLines('h2')], {
      status: 'added',
      binary: true,
    }),
    file('package-lock.json', [withoutLines('h3')], { binary: true }),
    file('scripts/release.sh', [withoutLines('h4')]),
    file(
      'docs/current',
      [hunk('h5', 1, ['+v2/guide', '\\ No newline at end of file'])],
      { status: 'added' },
    ),
    file('scripts/build.cmd', [hunk('h6', 1, CRLF_LINES)]),
    file('docs/café/設計.md', [
      hunk('h7', 1, [' # Café', '-Old menu', '+New menu']),
    ]),
    file('src/moved.ts', [withoutLines('h8')], {
      previousPath: 'src/old.ts',
      status: 'renamed',
    }),
    file('docs/a "quoted"\tname.md', [
      hunk('h9', 1, [' # Quoted', '-Old', '+New']),
    ]),
  ],
  [
    layer('c1.l1', 'Files that show no lines', ['h1', 'h2', 'h3', 'h4', 'h8']),
    layer('c1.l2', 'Files with unusual text', ['h5', 'h6', 'h7', 'h9']),
  ],
);

const LARGEST_HUNKS = 2_000;
const LARGEST_LAYERS = 100;
const HUNKS_IN_FILE = 4;

const largestHunk = (at: number): DiffHunkResponseDto =>
  hunk(`h${at + 1}`, 1 + (at % HUNKS_IN_FILE) * 100, [
    ' export const settings = {',
    ...Array.from({ length: 10 }, (_, line) => `-  before${line}: ${at},`),
    ...Array.from({ length: 12 }, (_, line) => `+  after${line}: ${at},`),
    ' };',
  ]);

export const largestStack = (): ChangeStackResponseDto => {
  const hunks = Array.from({ length: LARGEST_HUNKS }, (_, at) =>
    largestHunk(at),
  );
  const perLayer = LARGEST_HUNKS / LARGEST_LAYERS;

  return stackOf(
    'stack_largest',
    Array.from({ length: LARGEST_HUNKS / HUNKS_IN_FILE }, (_, at) =>
      file(
        `src/part-${Math.floor(at / 25)}/settings-${at}.ts`,
        hunks.slice(at * HUNKS_IN_FILE, (at + 1) * HUNKS_IN_FILE),
      ),
    ),
    Array.from({ length: LARGEST_LAYERS }, (_, at) =>
      layer(
        `c1.l${at + 1}`,
        `Settings part ${at + 1}`,
        hunks.slice(at * perLayer, (at + 1) * perLayer).map((each) => each.id),
      ),
    ),
  );
};
