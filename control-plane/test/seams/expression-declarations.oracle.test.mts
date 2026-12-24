// Whether the order in which names, fields and types are declared changes what a check says.
//
//   task and issue declared, or issue and task    // → issue.title is a string either way
//   issue.titel, near to title and to titles    // → the same suggestion either way
import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import { Scope } from '@platform/expressions/scope';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, orders, saying, seen } from './histories';

const engine = new CelExpressionEngine();

interface Expected {
  // Null where it does not check.
  readonly type: string | null;
  readonly suggests?: string;
}

const EXPRESSIONS: Readonly<Record<string, Expected>> = {
  'task.line': { type: 'string' },
  'task.line + issue.title': { type: 'string' },
  'task.points > issue.state.size': { type: 'bool' },
  'task.marks["a"]': { type: 'string' },
  'issue.state.name in issue.labels': { type: 'bool' },
  'owner.title': { type: 'string' },
  'owner == issue': { type: null },
  'body.anything.at.all': { type: 'dyn' },
  '[task.points, issue.state.size]': { type: 'list<int>' },
  '{"a": task.line}': { type: 'map<string, string>' },
  'issue.labels.filter(task, task != "a")': { type: 'list<string>' },
  'task.line + task.points': { type: null },
  'tsak.line': { type: null, suggests: 'task' },
  'task.lnie': { type: null, suggests: 'task.line' },
  'issue.state.nmae': { type: null, suggests: 'issue.state.name' },
  'owner.titel': { type: null, suggests: 'owner.title' },
  // As near to line as to lane: the first by name.
  'task.lxne': { type: null, suggests: 'task.lane' },
  'whatever.line': { type: null },
  'task. ==': { type: null },
};

const VARIABLES = {
  task: {
    schema: {
      line: 'string',
      lane: 'string',
      points: 'int',
      marks: 'map<string, string>',
    },
  },
  issue: 'Issue',
  owner: 'Person',
  body: 'dyn',
} as const;

const NAMES = ['task', 'issue', 'owner', 'body'] as const;
const TASK_FIELDS = ['line', 'lane', 'points', 'marks'] as const;
const ISSUE_FIELDS = ['title', 'labels', 'state'] as const;

const ISSUE = {
  title: 'string',
  labels: 'list<string>',
  state: { name: 'string', size: 'int' },
} as const;

const inOrder = <Key extends string, Value>(
  keys: readonly Key[],
  of: Readonly<Record<Key, Value>>,
): Record<string, Value> =>
  Object.fromEntries(keys.map((key) => [key, of[key]]));

const all = <T,>(items: readonly T[]): (readonly T[])[] =>
  orders(items).filter((each) => each.length === items.length);

interface Declared {
  readonly names: readonly (typeof NAMES)[number][];
  readonly task: readonly (typeof TASK_FIELDS)[number][];
  readonly issue: readonly (typeof ISSUE_FIELDS)[number][];
  // Whether the types, and the fields of a field, come the other way round.
  readonly turned: boolean;
}

const FIRST: Declared = {
  names: NAMES,
  task: TASK_FIELDS,
  issue: ISSUE_FIELDS,
  turned: false,
};

const DECLARED: readonly Declared[] = [
  ...all(NAMES).flatMap((names) =>
    all(ISSUE_FIELDS).map((issue) => ({ ...FIRST, names, issue })),
  ),
  ...all(TASK_FIELDS).flatMap((task) =>
    [false, true].map((turned) => ({ ...FIRST, task, turned })),
  ),
];

const scopeOf = ({ names, task, issue, turned }: Declared): Scope => {
  const types = [
    [
      'Issue',
      inOrder(issue, {
        ...ISSUE,
        state: turned
          ? { size: ISSUE.state.size, name: ISSUE.state.name }
          : ISSUE.state,
      }),
    ],
    [
      'Person',
      turned
        ? { age: 'int', title: 'string' }
        : { title: 'string', age: 'int' },
    ],
  ] as const;

  return Scope.of(
    inOrder(names, {
      ...VARIABLES,
      task: { schema: inOrder(task, VARIABLES.task.schema) },
    }),
  ).typed(turned ? [types[1], types[0]] : types);
};

oracleProperty({
  id: 'expression-declarations',
  law: {
    statement:
      'A check says the same whatever order the names, their fields and the types are declared in: the type of a sound expression, and of any other why it does not check, where in it, and what was meant. Of two names as near to a misspelt one, the first by name is meant.',
    authority:
      "Scope takes the names, fields and types as records, which have no order; it gives the names and fields sorted. expression.spec.ts: 'names the type a sound one evaluates to' and 'suggests the declared name nearest a misspelt one'.",
    limits:
      'Four names, a type with a field that has fields, and a second type. The words of a reason are compared between orders, and not with any of their own.',
  },
  owns: [
    'src/platform/expressions/cel-expression.engine.ts#CelExpressionEngine.check',
    'src/platform/expressions/cel-expression.engine.ts#CelExpressionEngine.environmentOf',
    'src/platform/expressions/scope.ts#Scope.fieldsAt',
    'src/platform/expressions/suggestion.ts#suggestionFor',
  ],
  histories: Object.keys(EXPRESSIONS).flatMap((source) =>
    DECLARED.map((declared) => ({ source, declared })),
  ),
  label: ({ source, declared: { names, task, issue, turned } }) =>
    `${source} with ${names.join()}; ${task.join()}; ${issue.join()}${turned ? ', turned' : ''}`,
  model: ({ source }) => {
    const { type, suggests = null } = EXPRESSIONS[source];

    return type === null ? { type, suggests } : { type };
  },
  driver: noting(({ source, declared }, observe) => {
    const check = engine.check(source, scopeOf(declared));

    observe('check', check);
    observe('in the first order', engine.check(source, scopeOf(FIRST)));
    observe(
      'says',
      check.valid
        ? { type: check.type }
        : { type: null, suggests: check.suggestion },
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'says',
      'its type, or what was meant',
      seen(observations, 'says'),
      expected,
    ) ??
    differs(
      'check',
      'the same in every order',
      seen(observations, 'check'),
      seen(observations, 'in the first order'),
    ) ??
    pass,
  calibrations: [
    {
      name: 'it has another type',
      law: 'its type, or what was meant',
      history: { enumerated: 0 },
      corrupt: saying('says', { type: 'int' }),
    },
    {
      name: 'the first order says something else',
      law: 'the same in every order',
      history: { enumerated: 0 },
      corrupt: saying('in the first order', { valid: false }),
    },
  ],
});
