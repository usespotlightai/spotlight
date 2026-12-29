// Which hooks Spotlight takes when somebody writes them, and that each of those can do what it says when its event comes.
//
//   on tool.using, a request to …/${{ event.tool }}     // → taken, and sent to …/grafana.search
//   on tool.using, a request to …/${{ event.branch }}   // → refused: that event has no branch
//   on tool.used, failure: block                        // → refused: it has happened already
import type {
  HookEventInstance,
  ListeningHook,
} from '@integrations/application/ports/hook-runtime.port';
import { taskViewOf } from '@integrations/application/ports/tasks-for-hooks.fake-spec';
import { hookMatching } from '@integrations/application/services/hook-matching';
import { hookToSave } from '@integrations/application/services/hooks-to-save';
import { HookDefinitionId } from '@integrations/domain/value-objects/hook-definition-id.vo';
import {
  HookEventFacts,
  type HookEventFields,
} from '@integrations/domain/value-objects/hook-event-facts.vo';
import type { HookEventName } from '@integrations/domain/value-objects/hook-event.vo';
import { HookKey } from '@integrations/domain/value-objects/hook-key.vo';
import { HookOccurrenceKey } from '@integrations/domain/value-objects/hook-occurrence-key.vo';
import { HookStepName } from '@integrations/domain/value-objects/hook-step-name.vo';
import { HookCompiler } from '@integrations/infrastructure/hooks/hook-compiler';
import { CompiledHookRuntime } from '@integrations/infrastructure/hooks/hook.runtime';
import type {
  DrizzleHookDefinitionsReader,
  StoredHookDefinition,
} from '@integrations/infrastructure/persistence/drizzle/readers/hook-definitions.reader';
import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import { firstOf } from '@shared-kernel/domain/item-at';
import { isJsonObject } from '@shared-kernel/domain/json-value';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const NOW = new Date('2026-12-28T10:00:00.000Z');

const TOOL = Tool.of('grafana.search');

// One of each event, with another value in each field.
const EVENTS: { readonly [E in HookEventName]: HookEventFields } = {
  'tool.using': { on: 'tool.using', tool: TOOL, inputs: { query: 'cpu' } },
  'tool.used': {
    on: 'tool.used',
    tool: TOOL,
    inputs: { query: 'cpu' },
    output: { found: 'three' },
    failed: true,
  },
  'run.starting': { on: 'run.starting' },
  'run.ended': { on: 'run.ended', outcome: 'completed' },
  'handover.submitting': {
    on: 'handover.submitting',
    to: 'review',
    note: 'ready',
  },
  'pull-request.opening': {
    on: 'pull-request.opening',
    pullRequest: null,
    repository: Repository.of('acme/web'),
    branch: 'add-a-column',
    title: 'Column',
    changed: ['db/1.sql', 'README.md'],
    changedComplete: true,
  },
  'pull-request.merged': {
    on: 'pull-request.merged',
    pullRequest: PullRequestUrl.of('https://github.com/acme/web/pull/7'),
    repository: Repository.of('acme/web'),
    mergeCommit: 'abc123',
    changed: ['db/1.sql', 'README.md'],
    changedComplete: true,
  },
  'task.opened': { on: 'task.opened' },
  'task.moved': { on: 'task.moved', from: 'triage', to: 'build' },
};

const ON: readonly HookEventName[] = [
  'tool.using',
  'tool.used',
  'run.starting',
  'run.ended',
  'handover.submitting',
  'pull-request.opening',
  'pull-request.merged',
  'task.opened',
  'task.moved',
];

const BEFORE: readonly HookEventName[] = [
  'tool.using',
  'run.starting',
  'handover.submitting',
  'pull-request.opening',
];

const ABOUT_TOOLS: readonly HookEventName[] = ['tool.using', 'tool.used'];

const ABOUT_CHANGES: readonly HookEventName[] = [
  'pull-request.opening',
  'pull-request.merged',
];

const IN_RUN: readonly HookEventName[] = [...BEFORE, 'tool.used', 'run.ended'];

// What an expression reads as, on the events that have it.
interface Reading {
  readonly on: readonly HookEventName[];
  readonly text: string;
}

const READINGS: Readonly<Record<string, Reading>> = {
  'task.id': { on: ON, text: 'task_1' },
  'task.title': { on: ON, text: 'Add' },
  'task.url': { on: ON, text: 'https://spotlight.example.com/t/1' },
  'task.line': { on: ON, text: 'delivery' },
  'task.station': { on: ON, text: 'Coding' },
  'task.stationKey': { on: ON, text: 'implementation' },
  'task.marks["slack.thread"]': { on: ON, text: 'C1' },
  'task.repositories[0]': { on: ON, text: 'acme/api' },
  'task.pullRequests[0]': {
    on: ON,
    text: 'https://github.com/acme/api/pull/3',
  },
  'task.owner': { on: [], text: '' },
  'run.id': { on: IN_RUN, text: 'run_1' },
  'run.model': { on: [], text: '' },
  'hook.key': { on: ON, text: 'told' },
  'hook.address': { on: ON, text: 'core/told' },
  'vars.team': { on: ON, text: 'core' },
  'event.at': { on: ON, text: NOW.toISOString() },
  'event.tool': { on: ABOUT_TOOLS, text: 'grafana.search' },
  'event.inputs.query': { on: ABOUT_TOOLS, text: 'cpu' },
  'event.output.found': { on: ['tool.used'], text: 'three' },
  '(event.failed ? "yes" : "no")': { on: ['tool.used'], text: 'yes' },
  'event.outcome': { on: ['run.ended'], text: 'completed' },
  'event.note': { on: ['handover.submitting'], text: 'ready' },
  'event.repository': { on: ABOUT_CHANGES, text: 'acme/web' },
  'event.branch': { on: ['pull-request.opening'], text: 'add-a-column' },
  'event.title': { on: ['pull-request.opening'], text: 'Column' },
  'event.changed[1]': { on: ABOUT_CHANGES, text: 'README.md' },
  'event.url': {
    on: ['pull-request.merged'],
    text: 'https://github.com/acme/web/pull/7',
  },
  'event.mergeCommit': { on: ['pull-request.merged'], text: 'abc123' },
  'event.from': { on: ['task.moved'], text: 'triage' },
  'event.reason': { on: [], text: '' },
  'secret.SLACK_TOKEN': { on: [], text: '' },
};

// This one goes by two names in two events.
const TO: ReadonlyMap<HookEventName, string> = new Map([
  ['handover.submitting', 'review'],
  ['task.moved', 'build'],
]);

// Where in a hook with two steps an expression stands, and which steps it can read there.
const PLACES = {
  when: [],
  'url of the first': [],
  url: ['first'],
  header: ['first'],
  body: ['first'],
  'an item of the body': ['first'],
  'input of a tool': ['first'],
  brief: ['first', 'second'],
} as const satisfies Record<string, readonly string[]>;

type Place = keyof typeof PLACES;

const isPlace = (name: string): name is Place => name in PLACES;

const STEP_READINGS: Readonly<Record<string, string>> = {
  'step.first.output.id': 'seven',
  'step.first.status': 'done',
  'step.second.status': 'failed',
  'step.third.status': '',
};

const textOf = (
  on: HookEventName,
  place: Place,
  expression: string,
): string | null => {
  if (expression === 'event.to') {
    return TO.get(on) ?? null;
  }

  const step = /^step\.(\w+)/.exec(expression)?.[1];

  if (step !== undefined) {
    return PLACES[place].some((each) => each === step)
      ? STEP_READINGS[expression]
      : null;
  }

  const reading = READINGS[expression];

  return reading.on.includes(on) ? reading.text : null;
};

type Document = Readonly<Record<string, unknown>>;

const read = (expression: string): string => `\${{ ${expression} }}`;

const REQUEST = { url: 'https://a.example.com/' };

const documentOf = (on: HookEventName, over: Document = {}): Document => ({
  key: 'told',
  on,
  steps: [
    { name: 'first', request: REQUEST },
    { name: 'second', request: REQUEST },
  ],
  vars: { team: 'core' },
  signing: { secret: `whsec_${'A'.repeat(32)}`, secretVersion: 3 },
  ...over,
});

const requesting = (request: Document): Document => ({
  steps: [
    { name: 'first', request: REQUEST },
    { name: 'second', request: { ...REQUEST, ...request } },
  ],
});

// The hook with the expression in its place. A condition says that it reads as this text.
const readingAt = (
  place: Place,
  expression: string,
  text: string,
): Document => {
  switch (place) {
    case 'when':
      return { when: `${expression} == ${JSON.stringify(text)}` };
    case 'url of the first':
      return {
        steps: [
          {
            name: 'first',
            request: { url: `https://a.example.com/?q=${read(expression)}` },
          },
        ],
      };
    case 'url':
      return requesting({
        url: `https://a.example.com/?q=${read(expression)}`,
      });
    case 'header':
      return requesting({ headers: { 'X-Read': `is ${read(expression)}` } });
    case 'body':
      return requesting({ body: read(expression) });
    case 'an item of the body':
      return requesting({ body: { list: [1, `is ${read(expression)}`] } });
    case 'input of a tool':
      return {
        steps: [
          { name: 'first', request: REQUEST },
          {
            name: 'second',
            call: 'slack.post-message',
            with: { text: read(expression) },
          },
        ],
      };
    case 'brief':
      return { brief: `Read ${read(expression)}.` };
  }
};

interface Rule {
  readonly over: Document;
  readonly isTaken: (on: HookEventName) => boolean;
  // It is taken, but is not for this task or this change.
  readonly isForOthers?: true;
}

const always = (): boolean => true;
const never = (): boolean => false;

const plain = { url: 'http://desk.internal/' };

const RULES: Readonly<Record<string, Rule>> = {
  'as it is': { over: {}, isTaken: always },
  'blocks on failure': {
    over: { failure: 'block' },
    isTaken: (on) => BEFORE.includes(on),
  },
  'has a brief': {
    over: { brief: 'Mind the tests.' },
    isTaken: (on) => on === 'run.starting',
  },
  'matches a tool': {
    over: { match: { tools: ['grafana.search'] } },
    isTaken: (on) => ABOUT_TOOLS.includes(on),
  },
  'matches a path': {
    over: { match: { paths: ['db/**'] } },
    isTaken: (on) => ABOUT_CHANGES.includes(on),
  },
  'matches another path': {
    over: { match: { paths: ['docs/**'] } },
    isTaken: (on) => ABOUT_CHANGES.includes(on),
    isForOthers: true,
  },
  'matches a path from the root': {
    over: { match: { paths: ['/db/'] } },
    isTaken: (on) => ABOUT_CHANGES.includes(on),
  },
  'matches a path from here': {
    over: { match: { paths: ['./db/'] } },
    isTaken: never,
  },
  'matches a path with two slashes': {
    over: { match: { paths: ['db/**', 'db//'] } },
    isTaken: never,
  },
  'matches one of two folders in braces': {
    over: { match: { paths: ['{db,docs}/**'] } },
    isTaken: never,
  },
  'matches all but a folder': {
    over: { match: { paths: ['!docs/'] } },
    isTaken: never,
  },
  'matches a path with a backslash': {
    over: { match: { paths: [String.raw`db\1.sql`] } },
    isTaken: never,
  },
  'matches a path with a space at its end': {
    over: { match: { paths: ['db/ '] } },
    isTaken: never,
  },
  'matches another line': {
    over: { match: { lines: ['others'] } },
    isTaken: always,
    isForOthers: true,
  },
  'matches the line and another station': {
    over: { match: { lines: ['delivery'], stations: ['others'] } },
    isTaken: always,
    isForOthers: true,
  },
  'matches another repository': {
    over: { match: { repositories: ['acme/others'] } },
    isTaken: always,
    isForOthers: true,
  },
  'matches the line and the station': {
    over: { match: { lines: ['delivery'], stations: ['implementation'] } },
    isTaken: always,
  },
  'matches both repositories': {
    over: { match: { repositories: ['acme/api', 'acme/web'] } },
    isTaken: always,
  },
  'matches no repository name': {
    over: { match: { repositories: ['acme'] } },
    isTaken: never,
  },
  'has no steps': { over: { steps: [] }, isTaken: never },
  'has two steps of one name': {
    over: {
      steps: [
        { name: 'second', request: REQUEST },
        { name: 'second', request: REQUEST },
      ],
    },
    isTaken: never,
  },
  'has a step that does nothing': {
    over: { steps: [{ name: 'second' }] },
    isTaken: never,
  },
  'has a step that does both': {
    over: {
      steps: [{ name: 'second', call: 'desk.look', request: REQUEST }],
    },
    isTaken: never,
  },
  'signs nothing': { over: { signing: null }, isTaken: never },
  'signs nothing and only calls': {
    over: {
      signing: null,
      steps: [{ name: 'second', call: 'desk.look' }],
    },
    isTaken: always,
  },
  'signs with OIDC': {
    over: { signing: { oidc: { audience: 'desk' } } },
    isTaken: always,
  },
  'sends in the clear': { over: requesting(plain), isTaken: never },
  'sends in the clear from the network': {
    over: requesting({ ...plain, from: 'network' }),
    isTaken: always,
  },
  'names runners in the network': {
    over: requesting({ from: 'network', runners: ['vpc'] }),
    isTaken: always,
  },
  'names runners without the network': {
    over: requesting({ runners: ['vpc'] }),
    isTaken: never,
  },
  'sets a header of ours': {
    over: requesting({ headers: { 'Webhook-Id': 'x' } }),
    isTaken: never,
  },
  'sets the content type': {
    over: requesting({ headers: { 'Content-Type': 'text/plain' } }),
    isTaken: never,
  },
  'sets the host': {
    over: requesting({ headers: { Host: 'x' } }),
    isTaken: never,
  },
  'sets the authorization': {
    over: requesting({ headers: { Authorization: 'x' } }),
    isTaken: never,
  },
  'has an address without https://': {
    over: requesting({ url: 'desk.example.com/x' }),
    isTaken: never,
  },
  'has an address without https:// around an expression': {
    over: requesting({ url: `desk.example.com/${read('task.id')}` }),
    isTaken: never,
  },
  'has a port where the scheme goes, from the network': {
    over: requesting({ url: 'desk.internal:8443/x', from: 'network' }),
    isTaken: never,
  },
  'goes by FTP from the network': {
    over: requesting({ url: 'ftp://desk.internal/x', from: 'network' }),
    isTaken: never,
  },
  'has a user and a password in its address': {
    over: requesting({ url: 'https://user:word@desk.example.com/' }),
    isTaken: never,
  },
  'has a user and a password in its address, from the network': {
    over: requesting({
      url: 'http://user:word@desk.internal/',
      from: 'network',
    }),
    isTaken: always,
  },
  'sends in the clear to what an expression names': {
    over: requesting({ url: `http://desk.example.com/${read('task.id')}` }),
    isTaken: never,
  },
  'sends in the clear to what an expression names, from the network': {
    over: requesting({
      url: `http://desk.internal/${read('task.id')}`,
      from: 'network',
    }),
    isTaken: always,
  },
  'has an address without a host': {
    over: requesting({ url: 'https://' }),
    isTaken: never,
  },
  'has a space in the host': {
    over: requesting({ url: `https://desk .example.com/${read('task.id')}` }),
    isTaken: never,
  },
  'has a space in the host after an expression': {
    over: requesting({ url: `https://${read('task.id')} .example.com/` }),
    isTaken: never,
  },
  'has a port that is none': {
    over: requesting({ url: 'https://desk.example.com:99999/' }),
    isTaken: never,
  },
  'has a space in the path': {
    over: requesting({ url: `https://desk.example.com/a b${read('task.id')}` }),
    isTaken: always,
  },
  'has a password from an expression in its address': {
    over: requesting({
      url: `https://user:${read('vars.team')}@desk.example.com/`,
    }),
    isTaken: never,
  },
  'has an at sign further on in its address': {
    over: requesting({ url: 'https://desk.example.com/@me?to=a@b.c' }),
    isTaken: always,
  },
  'has an address from an expression': {
    over: requesting({ url: read('"https://desk.example.com/" + task.id') }),
    isTaken: always,
  },
  'has a header on two lines': {
    over: requesting({ headers: { 'X-Note': 'one\ntwo' } }),
    isTaken: never,
  },
  'has a condition that is no bool': {
    over: { when: 'task.title' },
    isTaken: never,
  },
  'has a condition that does not parse': {
    over: { when: 'task.title ==' },
    isTaken: never,
  },
  'has a field that nobody knows': {
    over: { urgency: 'high' },
    isTaken: never,
  },
  'waits no time': { over: { timeoutSeconds: 0 }, isTaken: never },
  'waits a second': { over: { timeoutSeconds: 1 }, isTaken: always },
  'waits a second and a half': {
    over: { timeoutSeconds: 1.5 },
    isTaken: never,
  },
  'waits 30 seconds': { over: { timeoutSeconds: 30 }, isTaken: always },
  'waits 31 seconds': { over: { timeoutSeconds: 31 }, isTaken: never },
};

type History =
  | {
      readonly on: HookEventName;
      readonly place: Place;
      readonly expression: string;
    }
  | { readonly on: HookEventName; readonly rule: string };

const EXPRESSIONS = [
  ...Object.keys(READINGS),
  'event.to',
  ...Object.keys(STEP_READINGS),
];

const HISTORIES: readonly History[] = ON.flatMap((on): readonly History[] => [
  ...Object.keys(PLACES)
    .filter(isPlace)
    .flatMap((place) =>
      EXPRESSIONS.map((expression) => ({ on, place, expression })),
    ),
  ...Object.keys(RULES).map((rule) => ({ on, rule })),
]);

// What the hook comes to when its event comes, or that nobody could write it.
type Expected =
  | 'refused'
  | { readonly reads: string }
  | { readonly runs: boolean };

const expectedOf = (history: History): Expected => {
  const { on } = history;

  if ('rule' in history) {
    const { isTaken, isForOthers } = RULES[history.rule];

    return isTaken(on) ? { runs: isForOthers !== true } : 'refused';
  }

  const { place, expression } = history;
  const text = textOf(on, place, expression);

  return text === null || (place === 'brief' && on !== 'run.starting')
    ? 'refused'
    : { reads: text };
};

const expressions = new CelExpressionEngine();
const TEAM = TeamId.of('team_1');

const EARLIER = [
  {
    name: HookStepName.of('first'),
    status: 'done' as const,
    output: { id: 'seven' },
  },
];

const instanceOf = (on: HookEventName): HookEventInstance => ({
  on,
  occurrence: HookOccurrenceKey.of('occurrence_1'),
  firing: null,
  run: null,
  at: NOW,
  event: HookEventFacts.of(EVENTS[on]),
  task: taskViewOf({
    title: 'Add',
    station: 'Coding',
    marks: { 'slack.thread': 'C1' },
    pullRequest: 'https://github.com/acme/api/pull/3',
    // A run is there only while one of these events happens.
    runId: IN_RUN.includes(on) ? 'run_1' : null,
  }),
});

interface Listening {
  readonly runtime: CompiledHookRuntime;
  readonly hook: ListeningHook;
}

// The hook as it is read back from what was stored of it, or null where nobody could write it.
const storedOf = async (
  on: HookEventName,
  document: Document,
): Promise<Listening | null> => {
  const compiled = hookToSave(new HookCompiler(expressions), document);

  if (!compiled.ok) {
    if (compiled.problems.length === 0) {
      throw new Error('it is refused without a reason');
    }

    return null;
  }

  const asStored: unknown = JSON.parse(
    JSON.stringify(compiled.document.fields),
  );

  if (!isJsonObject(asStored)) {
    throw new Error('it is stored as no object');
  }

  const stored: StoredHookDefinition = {
    id: HookDefinitionId.of('hook_1'),
    key: HookKey.of('told'),
    teamId: TEAM,
    blocks: compiled.hook.blocks,
    version: 1,
    document: asStored,
  };

  if (JSON.stringify(stored.document).includes('whsec_')) {
    throw new Error('its secret is stored where everyone reads it');
  }

  const runtime = new CompiledHookRuntime(
    partial<DrizzleHookDefinitionsReader>({
      listening: async (teamId, asked) =>
        teamId.equals(TEAM) && asked === on ? [stored] : [],
    }),
    expressions,
    { generate: () => 'planned' },
    {
      find: async (teamId) => {
        if (!teamId.equals(TEAM)) {
          throw new Error('the key of another team');
        }

        return {
          id: teamId,
          workspaceId: WorkspaceId.of('workspace_1'),
          key: 'core',
          name: 'Core',
          members: [],
        };
      },
      inWorkspace: async () => {
        throw new Error('nobody lists the teams here');
      },
    },
  );
  const hook = firstOf(await runtime.listening(TEAM, on));

  if (!hook?.written || hook.broken !== null) {
    throw new Error(`it does not read any more: ${hook?.broken ?? 'gone'}`);
  }

  const asWritten = document.failure === 'block';

  if (hook.blocks !== asWritten || hook.written.blocks !== asWritten) {
    throw new Error('it forgot whether it blocks');
  }

  if (hook.written.timeoutSeconds !== (document.timeoutSeconds ?? 10)) {
    throw new Error('it forgot how long it waits');
  }

  return { runtime, hook };
};

const matching = ({ runtime, hook }: Listening, on: HookEventName): string => {
  const condition = hookMatching(runtime, hook, instanceOf(on));

  return typeof condition === 'string' ? condition : condition.unanswered;
};

const writtenAt = (
  place: Exclude<Place, 'when'>,
  { runtime, hook }: Listening,
  on: HookEventName,
): string | null => {
  if (place === 'brief') {
    const brief = runtime.briefed(hook, instanceOf(on), [
      ...EARLIER,
      {
        name: HookStepName.of('second'),
        status: 'failed',
        code: 'rejected',
        reason: 'no',
        output: null,
      },
    ]);

    return brief?.kind === 'text'
      ? (/^Read (.*)\.$/.exec(brief.text)?.[1] ?? null)
      : null;
  }

  const isFirst = place === 'url of the first';
  const step = runtime.written(
    hook,
    HookStepName.of(isFirst ? 'first' : 'second'),
    instanceOf(on),
    isFirst ? [] : EARLIER,
  );

  if (step.kind === 'unwritable') {
    return step.failure.reason;
  }

  if (step.kind === 'call') {
    return JSON.stringify(step.with);
  }

  if (place === 'header') {
    return step.headers['x-read'].replace('is ', '');
  }

  return place === 'url' || isFirst
    ? step.url.searchParams.get('q')
    : step.body;
};

// What the place holds where the expression reads as the text.
const holding = (place: Place, text: string): string => {
  const held: Partial<Record<Place, unknown>> = {
    body: text,
    'an item of the body': { list: [1, `is ${text}`] },
    'input of a tool': { text },
  };

  return place in held ? JSON.stringify(held[place]) : text;
};

const runsAsWritten = async (
  on: HookEventName,
  { over }: Rule,
): Promise<'refused' | { readonly runs: boolean }> => {
  const listening = await storedOf(on, documentOf(on, over));

  if (!listening) {
    return 'refused';
  }

  const { runtime, hook } = listening;
  const steps = hook.written?.steps ?? [];

  return {
    runs:
      matching(listening, on) === 'holds' &&
      steps.length > 0 &&
      steps.every(({ name, kind }) => {
        const step = runtime.written(hook, name, instanceOf(on), EARLIER);

        return (
          step.kind === kind &&
          (step.kind !== 'request' ||
            (hook.written?.requestDenial(name, step.url) === null &&
              step.signing !== null))
        );
      }),
  };
};

oracleProperty({
  id: 'hook-definitions-that-run',
  law: {
    statement:
      'A hook is taken exactly if each of its expressions reads only what its event, its task, its run, its variables and its earlier steps have, and if its addresses start with https://, or http:// from the network, name a host, and hold no user or password unless the network sends them, its headers are on one line, and it keeps the rules for its event: only a hook before an event blocks, only one on run.starting has a brief, tools and paths are matched only where there are some, and no path is written in a way that no file has, such as ./db/ or db//. What is taken is read back as it was written, without its secret, matches its event exactly if it is for that task and that change, and writes each step with what the expression names.',
    authority:
      "hook.compile.spec.ts: 'lets a step read only the steps before it', 'does not let a hook after an event read a run it has none of', 'rejects a brief on any event but run.starting', 'rejects a block on an event that has already happened', 'rejects reading a secret', 'rejects a request with no signing', 'rejects plain http unless the team’s network sends it', 'takes runners only on a request the network sends'. hook.vo.spec.ts for the timeout and the headers. What each event has is in the fields of HookEventFacts, written out here.",
    limits:
      'One expression at a time in a hook with up to two steps, on one event of each kind that has a value for every field, and one rule at a time for the rest. A list in braces, a ! at the start, a \\ and a space at an end are refused too, although a file can have such a name: ? stands for it, or / before the !. What a stored hook with something of this is told is in hook-views.service.spec.ts. A line break that an expression brings into a header, other characters that HTTP does not allow there and an address that an expression spoils are left out: Spotlight takes them, and the request fails. Left out too: whether the tools exist and the hosts are allowed (hook-definition.aggregate.spec.ts), an address without a scheme that an expression writes, and a merged pull request whose changed files are not known yet.',
  },
  owns: [
    'src/contexts/integrations/infrastructure/hooks/hook.compile.ts#compileHook',
    'src/contexts/integrations/infrastructure/hooks/hook-compiler.ts#HookCompiler.compile',
    'src/contexts/integrations/application/services/hooks-to-save.ts#hookToSave',
    'src/contexts/integrations/domain/services/hook-refusals.ts#hookRefusals',
    'src/contexts/integrations/infrastructure/hooks/hook-scopes.ts#firingScope',
    'src/contexts/integrations/infrastructure/hooks/hook-scopes.ts#steppingScope',
    'src/contexts/integrations/infrastructure/hooks/hook.runtime.ts#CompiledHookRuntime.written',
    'src/contexts/integrations/infrastructure/hooks/hook.runtime.ts#CompiledHookRuntime.condition',
    'src/contexts/integrations/infrastructure/hooks/hook.runtime.ts#CompiledHookRuntime.briefed',
  ],
  histories: [...HISTORIES],
  label: (history) =>
    'rule' in history
      ? `on ${history.on}: ${history.rule}`
      : `on ${history.on}: ${history.expression} in ${history.place}`,
  resolve: (history: History) => history,
  model: expectedOf,
  driver: noting(async (history, observe) => {
    const { on } = history;

    if ('rule' in history) {
      observe('comes to', await runsAsWritten(on, RULES[history.rule]));

      return;
    }

    const { place, expression } = history;
    const text = textOf(on, place, expression) ?? 'nothing';
    const listening = await storedOf(
      on,
      documentOf(on, readingAt(place, expression, text)),
    );

    if (!listening) {
      observe('comes to', 'refused');

      return;
    }

    if (place !== 'when') {
      const written = writtenAt(place, listening, on);

      observe('comes to', {
        reads: written === holding(place, text) ? text : written,
      });

      return;
    }

    const otherwise = await storedOf(
      on,
      documentOf(on, readingAt(place, expression, 'something else')),
    );
    const answers = [listening, otherwise].map(
      (each) => each && matching(each, on),
    );

    observe('comes to', {
      reads: answers.join() === 'holds,does-not-hold' ? text : answers,
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'comes to',
      'what is taken runs, and what cannot is refused',
      seen(observations, 'comes to'),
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
      name: 'it is refused',
      law: 'what is taken runs, and what cannot is refused',
      history: { enumerated: 0 },
      corrupt: saying('comes to', 'refused'),
    },
  ],
});
