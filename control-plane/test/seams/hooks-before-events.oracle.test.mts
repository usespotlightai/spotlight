// Whether a call of a tool goes on, when two hooks of the team are asked before it and the services behind them allow it, deny it, fail or do not answer.
//
//   a lets it go on; b denies it   // → it does not go on, because of b
//   a has no answer, and blocks    // → it does not go on, and b is not asked
//   a has no answer, and continues; b denies it   // → it does not go on, because of b
import { createHmac } from 'node:crypto';

import { OutboundHostsUnreadError } from '@identity/application/errors/outbound-hosts-unread.error';
import { scopedTo } from '@identity/application/ports/workspace-outbound-scope.fake-spec';
import type {
  DefinedIntegration,
  DefinedIntegrationsPort,
} from '@integrations/application/ports/defined-integrations.port';
import type { HookCall } from '@integrations/application/ports/hook-calls.port';
import type {
  CallAttempt,
  CallAuth,
  IntegrationRuntimePort,
  ResolvedTool,
} from '@integrations/application/ports/integration-runtime.port';
import { taskViewOf } from '@integrations/application/ports/tasks-for-hooks.fake-spec';
import type { CallAuthResolver } from '@integrations/application/services/call-auth-resolver.service';
import type { HookCallbackTokens } from '@integrations/application/services/hook-callback-tokens.service';
import { HookSteps } from '@integrations/application/services/hook-steps.service';
import { RunBeforeHooks } from '@integrations/application/services/run-before-hooks.service';
import type { UnmeteredCalls } from '@integrations/application/services/unmetered-calls.service';
import { ActsAs } from '@integrations/domain/value-objects/acts-as.vo';
import { HookDefinitionId } from '@integrations/domain/value-objects/hook-definition-id.vo';
import { usingTool } from '@integrations/domain/value-objects/hook-event-facts.fake-spec';
import { HookKey } from '@integrations/domain/value-objects/hook-key.vo';
import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import { Integration } from '@integrations/domain/value-objects/integration.vo';
import { ProvidedTool } from '@integrations/domain/value-objects/provided-tool.vo';
import { RunAttemptRef } from '@integrations/domain/value-objects/run-attempt-ref.vo';
import { ToolBacking } from '@integrations/domain/value-objects/tool-backing.vo';
import { HookRequests } from '@integrations/infrastructure/hooks/hook-requests';
import { CompiledHookRuntime } from '@integrations/infrastructure/hooks/hook.runtime';
import { allowingOutbound } from '@integrations/infrastructure/outbound/outbound-policy.fake-spec';
import type {
  DrizzleHookDefinitionsReader,
  StoredHookDefinition,
} from '@integrations/infrastructure/persistence/drizzle/readers/hook-definitions.reader';
import { headersOf } from '@integrations/integrations.requests.fake-spec';
import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import type {
  NetworkCallsPort,
  NetworkCallState,
} from '@runs/application/ports/network-calls.port';
import type { EffectsPort } from '@shared-kernel/application/ports/effects.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { isJsonObject } from '@shared-kernel/domain/json-value';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { InputSchema } from '@shared-kernel/domain/value-objects/input-schema.vo';
import { SigningSecret } from '@shared-kernel/domain/value-objects/signing-secret.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { vi } from 'vitest';

import { noting, saying, seen } from './histories';

const NOW = Date.UTC(2026, 11, 28, 10);
const SECOND = 1_000;

// How long one hook may take as it is written here, and all of them together.
const HOOK_MS = 10 * SECOND;
const LONGEST_MS = 30 * SECOND;
const ALL_MS = 60 * SECOND;

type Key = 'a' | 'b' | 'c';

type Mode = 'block' | 'continue';

type StepName = 'first' | 'second';

type Way = 'request' | 'network' | 'call';

// What one step comes to by the rule: it does its work, denies the event, or fails, after it has taken its time.
interface Step {
  readonly name: StepName;
  readonly way: Way;
  // The service is asked. Otherwise Spotlight stops before it sends anything.
  readonly isAsked: boolean;
  readonly ends: 'done' | 'denied' | 'failed';
  readonly takes: 'a moment' | 'all its time';
}

// What a hook does by the rule, before its steps are asked.
interface Behaviour {
  readonly reads?:
    | 'broken'
    | 'another tool'
    | 'another task'
    | 'does not hold'
    | 'a condition'
    | 'in doubt';
  readonly steps: readonly Step[];
}

const step = (
  way: Way,
  ends: Step['ends'],
  more: Partial<Step> = {},
): Behaviour => ({
  steps: [
    { name: 'first', way, isAsked: true, ends, takes: 'a moment', ...more },
  ],
});

const unsent = (way: Way): Behaviour => step(way, 'failed', { isAsked: false });

const BEHAVIOURS = {
  'lets it go on': step('request', 'done'),
  'denies it': step('request', 'denied'),
  'denies it, with an error': step('request', 'failed'),
  'denies it at the end of a long answer': step('request', 'denied'),
  'lets it go on in a long answer': step('request', 'done'),
  'answers more than Spotlight reads': step('request', 'failed'),
  'does not stop answering': step('request', 'failed'),
  'denies it with true': step('request', 'denied'),
  'denies it with a space': step('request', 'denied'),
  'denies it with an object': step('request', 'denied'),
  'denies it with false': step('request', 'done'),
  'denies it with nothing': step('request', 'done'),
  'answers without a body': step('request', 'done'),
  'answers in plain words': step('request', 'done'),
  'answers with JSON that ends early': step('request', 'failed'),
  'answers in words that say they are JSON': step('request', 'failed'),
  'answers in bytes that are no text': step('request', 'failed'),
  'denies it after a byte order mark': step('request', 'denied'),
  'denies it behind words that are no JSON': step('request', 'failed'),
  'answers with nothing that says it was packed': step('request', 'failed'),
  'answers in a packing that nobody knows': step('request', 'failed'),
  'answers in lists that go too deep': step('request', 'failed'),
  'answers 500': step('request', 'failed'),
  'sends it elsewhere': step('request', 'failed'),
  'sends our token and signature back': step('request', 'done'),
  'sends our token back in other letters': step('request', 'done'),
  'denies it with our token': step('request', 'denied'),
  'fails with our token in the error': step('request', 'failed'),
  'cannot be reached': step('request', 'failed'),
  'stops in the middle of a denial': step('request', 'failed'),
  'has no answer in time': step('request', 'failed', { takes: 'all its time' }),
  'first lets it go on, then denies it': {
    steps: [
      ...step('request', 'done').steps,
      ...step('request', 'denied', { name: 'second' }).steps,
    ],
  },
  'first fails, then would let it go on': {
    steps: [
      ...step('request', 'failed').steps,
      ...step('request', 'done', { name: 'second' }).steps,
    ],
  },
  'first takes all its time, then would let it go on': {
    steps: [
      ...step('request', 'done', { takes: 'all its time' }).steps,
      ...step('request', 'done', { name: 'second' }).steps,
    ],
  },
  'does not read any more': { reads: 'broken', steps: [] },
  'is for another line': {
    reads: 'another task',
    steps: step('request', 'denied').steps,
  },
  'is for another station': {
    reads: 'another task',
    steps: step('request', 'denied').steps,
  },
  'is for another repository': {
    reads: 'another task',
    steps: step('request', 'denied').steps,
  },
  'is for another tool': {
    reads: 'another tool',
    steps: step('request', 'denied').steps,
  },
  'has a condition that does not hold': {
    reads: 'does not hold',
    steps: step('request', 'denied').steps,
  },
  'has a condition on its address': {
    reads: 'a condition',
    steps: step('request', 'denied').steps,
  },
  'has a condition that says neither': {
    reads: 'in doubt',
    steps: step('request', 'denied').steps,
  },
  'has a condition that fails': {
    reads: 'in doubt',
    steps: step('request', 'denied').steps,
  },
  'has a condition that fails and a step that cannot be written': {
    reads: 'in doubt',
    steps: unsent('request').steps,
  },
  'has a condition about a name that cannot be read': {
    reads: 'a condition',
    steps: step('request', 'done').steps,
  },
  'goes to an address with a password': step('request', 'failed'),
  'cannot be written': unsent('request'),
  'goes to a host that nobody allowed': unsent('request'),
  'goes to a host that the workspace does not allow': unsent('request'),
  'goes out while the hosts of the workspace cannot be read': unsent('request'),
  'goes out after too many others': unsent('request'),
  'has lost its secret': unsent('request'),
  'gets no token to call back with': unsent('request'),
  'lets it go on from the network': step('network', 'done'),
  'denies it from the network': step('network', 'denied'),
  'denies it from the network at the end of a long answer': step(
    'network',
    'denied',
  ),
  'answers from the network with an error': step('network', 'failed'),
  'answers more from the network than a host sends': step('network', 'failed'),
  'sends our token back from the network': step('network', 'done'),
  'sends the password of its address back from the network': step(
    'network',
    'done',
  ),
  'cannot be reached from the network': step('network', 'failed'),
  'has no host in the network in time': step('network', 'failed', {
    takes: 'all its time',
  }),
  'calls a tool': step('call', 'done'),
  'calls a tool that refuses': step('call', 'failed'),
  'calls a tool that breaks': step('call', 'failed'),
  'calls a tool that takes too long': step('call', 'failed', {
    takes: 'all its time',
  }),
  'calls a tool that nobody offers any more': unsent('call'),
} as const satisfies Record<string, Behaviour>;

type Doing = keyof typeof BEHAVIOURS;

const isDoing = (name: string): name is Doing => name in BEHAVIOURS;

const DOINGS = Object.keys(BEHAVIOURS).filter(isDoing);

const MODES: readonly Mode[] = ['block', 'continue'];

interface Written {
  readonly does: Doing;
  readonly mode: Mode;
}

interface History {
  readonly a: Written;
  readonly b: Written;
  // A third one, where each of them may take 30 seconds.
  readonly c: Written | null;
  // How long whoever asks can wait for all.
  readonly within: 'a minute' | 'the time of one hook';
  // While a is asked, somebody changes b to do the contrary, or deletes it. After that the tool is called again.
  readonly meanwhile: 'nothing' | 'b is changed' | 'b is deleted';
}

const WRITTEN = DOINGS.flatMap((does) =>
  MODES.map((mode): Written => ({ does, mode })),
);

const historyOf = (
  a: Written,
  b: Written,
  more: Partial<History> = {},
): History => ({
  a,
  b,
  c: null,
  within: 'a minute',
  meanwhile: 'nothing',
  ...more,
});

const takesTime = ({ does }: Written): boolean => {
  const { steps }: Behaviour = BEHAVIOURS[does];

  return steps.some((each) => each.takes === 'all its time');
};

const DECIDING = WRITTEN.filter(
  ({ does }) => does === 'lets it go on' || does === 'denies it',
);

// Other ways to say what another behaviour says already. Two of them are not tried together.
const WAYS_TO_SAY: ReadonlySet<Doing> = new Set([
  'denies it with true',
  'denies it with a space',
  'denies it with an object',
  'denies it with false',
  'denies it with nothing',
  'denies it after a byte order mark',
  'denies it with our token',
  'denies it at the end of a long answer',
  'denies it from the network at the end of a long answer',
  'lets it go on in a long answer',
  'answers more than Spotlight reads',
  'answers more from the network than a host sends',
  'does not stop answering',
  'answers with JSON that ends early',
  'answers in words that say they are JSON',
  'answers in bytes that are no text',
  'denies it behind words that are no JSON',
  'answers with nothing that says it was packed',
  'answers in a packing that nobody knows',
  'answers in lists that go too deep',
  'sends our token back in other letters',
  'sends the password of its address back from the network',
  'answers from the network with an error',
  'sends our token and signature back',
  'sends our token back from the network',
  'fails with our token in the error',
] satisfies readonly Doing[]);

const QUICK_OR_SLOW: readonly Written[] = (
  [
    'lets it go on',
    'has no answer in time',
    'has no host in the network in time',
    'calls a tool that takes too long',
  ] as const
).map((does) => ({ does, mode: 'continue' }));

const HISTORIES: readonly History[] = [
  ...QUICK_OR_SLOW.flatMap((a) =>
    QUICK_OR_SLOW.flatMap((b) =>
      WRITTEN.filter(
        (c) => takesTime(c) || DECIDING.some((each) => each === c),
      ).map((c) => historyOf(a, b, { c })),
    ),
  ),
  ...WRITTEN.flatMap((a) =>
    WRITTEN.filter(
      (b) => !WAYS_TO_SAY.has(a.does) || !WAYS_TO_SAY.has(b.does),
    ).map((b) => historyOf(a, b)),
  ),
  ...WRITTEN.filter(takesTime).flatMap((a) =>
    WRITTEN.map((b) => historyOf(a, b, { within: 'the time of one hook' })),
  ),
  ...WRITTEN.flatMap((a) =>
    DECIDING.flatMap((b) =>
      (['b is changed', 'b is deleted'] as const).map((meanwhile) =>
        historyOf(a, b, { meanwhile }),
      ),
    ),
  ),
];

const UNREADABLE = 'has a condition about a name that cannot be read';

const hasCondition = (does: Doing): boolean =>
  does.startsWith('has a condition');

const mostOf = ({ c }: History): number => (c === null ? HOOK_MS : LONGEST_MS);

interface Expected {
  readonly decision: 'goes on' | `stopped by ${Key}`;
  readonly asked: readonly string[];
  // Where people read why a hook was asked whose condition was in doubt.
  readonly doubts: readonly string[];
}

const writtenIn = ({
  a,
  b,
  c,
}: History): readonly (readonly [Key, Written])[] => [
  ['a', a],
  ['b', b],
  ...(c === null ? [] : [['c', c] as const]),
];

const decidedBy = (history: History): Expected => {
  const unreadable = [history.a, history.b].some(
    ({ does }) => does === UNREADABLE,
  );
  const until = history.within === 'a minute' ? ALL_MS : HOOK_MS;
  const asked: string[] = [];
  const doubts: string[] = [];
  let now = 0;

  for (const [key, { does, mode }] of writtenIn(history)) {
    const { reads, steps }: Behaviour = BEHAVIOURS[does];
    const stopped: Expected = {
      decision: `stopped by ${key}`,
      asked,
      doubts,
    };

    if (
      reads === 'broken' ||
      (unreadable && hasCondition(does) && mode === 'block')
    ) {
      if (mode === 'block') {
        return stopped;
      }

      continue;
    }

    if (
      reads === 'another tool' ||
      reads === 'another task' ||
      reads === 'does not hold' ||
      (reads === 'in doubt' && mode === 'continue')
    ) {
      continue;
    }

    const deadline = Math.min(now + mostOf(history), until);

    for (const each of steps) {
      const left = deadline - now;

      if (left > 0 && each.isAsked) {
        asked.push(`${key} ${each.name} by ${each.way} for ${left} ms`);
        now += each.takes === 'all its time' ? left : 0;
      }

      const isDenied = left > 0 && each.ends === 'denied';

      if (reads === 'in doubt') {
        doubts.push(
          ...(left > 0 ? [`${key} in the trace`] : []),
          ...(isDenied ? [] : [`${key} in the log`, `${key} in the denial`]),
        );
      }

      if (left > 0 && each.ends === 'done') {
        continue;
      }

      if (isDenied || mode === 'block') {
        return stopped;
      }

      break;
    }
  }

  return { decision: 'goes on', asked, doubts };
};

// What b does once it is changed. Deleted, it does what one does that is for another tool.
const changed = ({ b, meanwhile }: History): Written => ({
  mode: b.mode,
  does:
    meanwhile === 'b is deleted' || b.does === 'denies it'
      ? 'is for another tool'
      : 'does not read any more',
});

interface Expectation {
  readonly first: Expected;
  readonly again: Expected | null;
}

const expectedOf = (history: History): Expectation => {
  const first = decidedBy(history);

  if (history.meanwhile === 'nothing') {
    return { first, again: null };
  }

  const isChanged = first.asked.some((each) => each.startsWith('a '));

  return {
    first,
    again: decidedBy(isChanged ? { ...history, b: changed(history) } : history),
  };
};

const secretOf = (key: string): SigningSecret =>
  SigningSecret.of(
    `whsec_${Buffer.from(key.repeat(32).slice(0, 32)).toString('base64')}`,
  );

const callbackOf = (key: string): string => `callback-token-of-${key}`;

const ALLOWED = '*.example.com';
const IN_WORKSPACE = ['a.example.com', 'b.example.com', 'c.example.com'];

const PASSWORD = 'pa55word';

const urlOf = (key: Key, does: Doing, name: StepName): string => {
  const others: Partial<Record<Doing, string>> = {
    'goes to an address with a password': `https://user:${PASSWORD}@${key}.example.com/${name}`,
    'sends the password of its address back from the network': `http://user:${PASSWORD}@${key}.example.com/${name}`,
    'goes to a host that nobody allowed': `https://${key}.example.org/${name}`,
    'goes to a host that the workspace does not allow': `https://${key}.others.example.com/${name}`,
    'cannot be written': `https://${key}.example.com/\${{ event.inputs.missing }}`,
    'has a condition that fails and a step that cannot be written': `https://${key}.example.com/\${{ event.inputs.missing }}`,
  };

  return others[does] ?? `https://${key}.example.com/${name}`;
};

const CONDITIONS: Partial<Record<Doing, string>> = {
  'has a condition that does not hold': "event.inputs.query == 'memory'",
  'has a condition on its address': "hook.address.startsWith('core/')",
  'has a condition that says neither': 'event.inputs.query',
  'has a condition that fails': "event.inputs.missing == 'memory'",
  'has a condition that fails and a step that cannot be written':
    "event.inputs.missing == 'memory'",
  [UNREADABLE]: "event.inputs.query == 'cpu'",
};

const MATCHES: Partial<Record<Doing, Readonly<Record<string, unknown>>>> = {
  'is for another line': { lines: ['others'] },
  'is for another station': { stations: ['others'] },
  'is for another repository': { repositories: ['acme/others'] },
};

const definitionOf = (
  key: Key,
  { does, mode }: Written,
  most = HOOK_MS,
): StoredHookDefinition => {
  const { reads, steps }: Behaviour = BEHAVIOURS[does];
  const when = CONDITIONS[does];

  return {
    id: HookDefinitionId.of(`hook_${key}`),
    key: HookKey.of(key),
    teamId: TeamId.of('team_1'),
    blocks: mode === 'block',
    version: 1,
    document: {
      key,
      on: 'tool.using',
      match: {
        tools: [reads === 'another tool' ? 'grafana.other' : 'grafana.search'],
        ...MATCHES[does],
      },
      ...(when === undefined ? {} : { when }),
      // A field that a version of Spotlight took away.
      ...(reads === 'broken' ? { urgency: 'high' } : {}),
      steps:
        reads === 'broken'
          ? [{ name: 'first', call: `desk.look-${key}` }]
          : steps.map(({ name, way }) =>
              way === 'call'
                ? { name, call: `desk.look-${key}`, with: { asked: key } }
                : {
                    name,
                    request: {
                      url: urlOf(key, does, name),
                      ...(way === 'network' ? { from: 'network' } : {}),
                    },
                  },
            ),
      signing: { secretVersion: 1 },
      failure: mode,
      ...(most === HOOK_MS ? {} : { timeoutSeconds: most / SECOND }),
    },
  };
};

const lookOf = (key: Key): ProvidedTool =>
  ProvidedTool.of({
    readOnly: true,
    integration: IntegrationKey.of('desk'),
    name: `look-${key}`,
    description: 'Look',
    inputs: [
      {
        name: 'asked',
        schema: InputSchema.of({ type: 'string' }),
        description: 'Who',
        required: true,
        defaulted: false,
        stdin: false,
      },
    ],
    backing: ToolBacking.action('look'),
    approval: null,
  });

const DESK = Integration.of({
  key: IntegrationKey.of('desk'),
  apiSpecs: ['mcp'],
  connectsOver: null,
  actsAs: ActsAs.team(),
});

const DEFINED: readonly DefinedIntegration[] = [];

const isKey = (raw: unknown): raw is Key =>
  raw === 'a' || raw === 'b' || raw === 'c';

const keyOf = (raw: unknown): Key => {
  if (!isKey(raw)) {
    throw new Error(`nobody named ${String(raw)} here`);
  }

  return raw;
};

const expressions = new CelExpressionEngine();

// Longer than what Spotlight stores of an answer.
const LONG = 'x'.repeat(20_000);
const DENIED_AT_THE_END = `{"findings":"${LONG}","deny":"no"}`;

// One byte more than Spotlight reads, with the denial in the part that it does read.
const TOO_LONG = `{"deny":"no","findings":"${'x'.repeat(1024 * 1024 - 26)}"}`;

const HOST_SENDS_BYTES = 256 * 1024;
// It reads as whole, but nobody knows whether more came.
const CUT_BY_HOST = '{}'.padEnd(HOST_SENDS_BYTES);

const NETWORK_ANSWERS: Partial<Record<Doing, string>> = {
  'denies it from the network': '{"deny":"no"}',
  'denies it from the network at the end of a long answer': DENIED_AT_THE_END,
  'answers more from the network than a host sends': CUT_BY_HOST,
  'sends the password of its address back from the network': `{"got":"Basic ${btoa(`user:${PASSWORD}`)} ${PASSWORD}"}`,
};

// Each letter by its number, as JSON may write it.
const inNumbers = (text: string): string =>
  [...text]
    .map((each) => `\\u${each.charCodeAt(0).toString(16).padStart(4, '0')}`)
    .join('');

const inLetters = (text: string): string =>
  text.replace(/\\+u([0-9a-f]{4})/gi, (_all, code: string) =>
    String.fromCharCode(parseInt(code, 16)),
  );

const withoutEnd = (): ReadableStream<Uint8Array> => {
  let chunks = 0;

  return new ReadableStream({
    pull(controller) {
      chunks += 1;

      if (chunks > 100) {
        throw new Error('it would be read until the memory is full');
      }

      controller.enqueue(new Uint8Array(64 * 1024));
    },
  });
};

const ANSWERS: Partial<
  Record<Doing, (sent: Readonly<Record<string, string>>) => Response>
> = {
  'denies it with true': () => new Response('{"deny":true}'),
  'denies it with a space': () => new Response('{"deny":" "}'),
  'denies it with an object': () => new Response('{"deny":{"rule":7}}'),
  'denies it with false': () => new Response('{"deny":false}'),
  'denies it with nothing': () => new Response('{"deny":""}'),
  'answers with JSON that ends early': () => new Response('{"deny":"no"'),
  'answers in words that say they are JSON': () =>
    new Response('no', { headers: { 'content-type': 'application/json' } }),
  'answers in bytes that are no text': () =>
    new Response(Uint8Array.of(0x1f, 0x8b, 0x08, 0x00)),
  'denies it after a byte order mark': () =>
    new Response('\uFEFF{"deny":"no"}'),
  'denies it behind words that are no JSON': () =>
    new Response(`)]}',\n{"deny":"no"}`),
  // What is left of an answer that is cut inside its gzip, once fetch has unpacked it.
  'answers with nothing that says it was packed': () =>
    new Response('', { headers: { 'content-encoding': 'gzip' } }),
  'answers in a packing that nobody knows': () =>
    new Response('ok', { headers: { 'content-encoding': 'compress' } }),
  'answers in lists that go too deep': () =>
    new Response(`${'['.repeat(20_000)}${']'.repeat(20_000)}`),
  'sends our token back in other letters': (sent) =>
    new Response(
      `{"got":"${inNumbers(sent['spotlight-callback-token'] ?? '')}","findings":"${LONG}"}`,
    ),
  'sends our token and signature back': (sent) =>
    new Response(JSON.stringify(sent)),
  'denies it with our token': (sent) =>
    new Response(JSON.stringify({ deny: sent['spotlight-callback-token'] })),
  'fails with our token in the error': (sent) => {
    throw new Error(`no ${sent['spotlight-callback-token']}`);
  },
  'denies it at the end of a long answer': () =>
    new Response(DENIED_AT_THE_END),
  'lets it go on in a long answer': () =>
    new Response(`{"findings":"${LONG}"}`),
  'answers more than Spotlight reads': () => new Response(TOO_LONG),
  'does not stop answering': () => new Response(withoutEnd()),
  'denies it, with an error': () =>
    new Response('{"deny":"no"}', { status: 422 }),
  'answers without a body': () => new Response(null, { status: 204 }),
  'answers in plain words': () => new Response('deny', { status: 200 }),
  'answers 500': () => new Response('{"allow":true}', { status: 500 }),
  'sends it elsewhere': () =>
    new Response(null, {
      status: 307,
      headers: { location: 'https://a.example.com/second' },
    }),
  'cannot be reached': () => {
    throw Object.assign(new TypeError('fetch failed'), {
      cause: Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }),
    });
  },
  'stops in the middle of a denial': () =>
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"deny":"n'));
          controller.error(new Error('the connection reset'));
        },
      }),
      { status: 200 },
    ),
};

class World {
  now = NOW;

  readonly asked: string[] = [];

  // What a person could read of it afterwards.
  readonly told: unknown[] = [];

  readonly doubts: string[] = [];

  readonly #calls = new Map<
    string,
    { readonly key: Key; readonly timeoutMs: number }
  >();

  #stored: readonly StoredHookDefinition[];

  // Whose step it is. Spotlight asks for a token to call back with before it sends a request.
  #turn: Key | null = null;

  constructor(private readonly history: History) {
    this.#stored = [
      ...writtenIn(history)
        .map(([key, each]) => definitionOf(key, each, mostOf(history)))
        .reverse(),
      { ...definitionOf('a', history.a), teamId: TeamId.of('team_2') },
    ];
  }

  // Decides one call of the tool, and with its change also the next one.
  async decided(): Promise<readonly Expected['decision'][]> {
    const clock = {
      now: () => new Date(this.now),
      sleep: async () => {},
    };
    const runtime = new CompiledHookRuntime(
      partial<DrizzleHookDefinitionsReader>({
        listening: async (teamId, on) =>
          this.#stored
            .filter(
              (each) => each.teamId.equals(teamId) && each.document.on === on,
            )
            .map((each) => structuredCloneOf(each))
            .sort((one, other) => (one.key.value < other.key.value ? -1 : 1)),
      }),
      expressions,
      { generate: () => 'planned' },
      {
        find: async (teamId) => {
          if (!teamId.equals(TeamId.of('team_1'))) {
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
    const logged = (...said: unknown[]): void => {
      this.told.push(said);
      const [fields] = said;

      if (isJsonObject(fields)) {
        this.#doubted(fields.hook, fields.askedBecause, 'log');
      }
    };
    const logger: LoggerPort = {
      debug: logged,
      info: logged,
      warn: logged,
      error: logged,
    };
    const steps = new HookSteps(
      runtime,
      this.#requests(clock),
      partial<DefinedIntegrationsPort>({
        ofTeam: async (teamId) => {
          if (teamId.value !== 'team_1') {
            throw new Error('the integrations of another team');
          }

          return DEFINED;
        },
      }),
      partial<IntegrationRuntimePort>({
        tool: async (definitions, tool, task) => {
          if (definitions !== DEFINED || task.taskId.value !== 'task_1') {
            throw new Error(
              'a tool of other integrations, or for another task',
            );
          }

          return this.#resolved(keyOf(tool.value.replace('desk.look-', '')));
        },
      }),
      partial<CallAuthResolver>({
        of: async (teamId, integration) => {
          if (teamId.value !== 'team_1' || integration !== DESK) {
            throw new Error('the credentials of others');
          }

          return partial<CallAuth>({});
        },
      }),
      partial<HookCallbackTokens>({
        issued: async ({ workspaceId, taskId, hook }) => {
          if (
            workspaceId.value !== 'workspace_1' ||
            taskId.value !== 'task_1'
          ) {
            throw new Error('a token for another task');
          }

          this.#turn = keyOf(hook.value);

          if (this.#doing(this.#turn) === 'gets no token to call back with') {
            throw new Error('the database is away');
          }

          return callbackOf(hook.value);
        },
      }),
      {
        record: async (run, call: HookCall) => {
          if (run.runId.value !== 'run_1' || run.attempt !== 1) {
            throw new Error('the trace of another run');
          }

          this.told.push(call);
          this.#doubted(call.hook, call.note, 'trace');
        },
      },
      { record: async () => 'journalled' },
      partial<UnmeteredCalls>({}),
      clock,
      logger,
      partial<EffectsPort>({}),
    );
    const { within, a, b, meanwhile } = this.history;
    const inputs: Readonly<Record<string, unknown>> =
      a.does === UNREADABLE || b.does === UNREADABLE
        ? { query: 'cpu', ['constructor']: 'x' }
        : { query: 'cpu' };
    let ids = 0;
    const before = new RunBeforeHooks(
      runtime,
      steps,
      { generate: () => `occurrence_${++ids}` },
      clock,
      logger,
      {
        currentOf: async (runId) => RunAttemptRef.of(runId, 1),
      },
    );
    const decide = async (): Promise<Expected['decision']> => {
      const decision = await before.decide(
        taskViewOf(),
        usingTool('grafana.search', inputs),
        within === 'a minute' ? null : new Date(NOW + HOOK_MS),
      );

      this.told.push(decision.denyReason);
      this.#doubted(
        /hook (\w+)/i.exec(decision.denyReason ?? '')?.[1],
        decision.denyReason,
        'denial',
      );

      return decision.denies
        ? `stopped by ${keyOf(/hook (\w+)/i.exec(decision.denyReason ?? '')?.[1])}`
        : 'goes on';
    };
    const first = await decide();

    if (meanwhile === 'nothing') {
      return [first];
    }

    this.asked.push('again');

    return [first, await decide()];
  }

  #doubted(hook: unknown, text: unknown, where: string): void {
    if (typeof text === 'string' && text.includes('so the hook was asked')) {
      this.doubts.push(`${keyOf(hook)} in the ${where}`);
    }
  }

  #doing(key: Key): Doing {
    const doing = this.history[key]?.does;

    if (doing === undefined) {
      throw new Error(`there is no hook ${key}`);
    }

    return doing;
  }

  #askedOf(key: Key, name: string, way: Way, ms: number): void {
    this.asked.push(`${key} ${name} by ${way} for ${ms} ms`);

    if (key === 'a' && this.history.meanwhile !== 'nothing') {
      const others = this.#stored.filter((each) => each.key.value !== 'b');
      this.#stored =
        this.history.meanwhile === 'b is deleted'
          ? others
          : [
              ...others,
              {
                ...definitionOf('b', changed(this.history)),
                version: 2,
              },
            ];
    }
  }

  // The step of the behaviour as the model has it, and the time it takes.
  #answering(key: Key, name: string, ms: number): Step {
    const { steps }: Behaviour = BEHAVIOURS[this.#doing(key)];
    const found = steps.find((each) => each.name === name);

    if (!found) {
      throw new Error(`hook ${key} has no step ${name}`);
    }

    this.now += found.takes === 'all its time' ? ms : 0;

    return found;
  }

  #requests(clock: { now(): Date; sleep(): Promise<void> }): HookRequests {
    return new HookRequests(
      {
        callbackUrl: 'https://spotlight.example.com/api/hook-callbacks',
        policy: allowingOutbound([ALLOWED]),
      },
      {
        signingSecretOf: async (id) => {
          const key = keyOf(id.value.replace('hook_', ''));

          return this.#doing(key) === 'has lost its secret'
            ? null
            : secretOf(key);
        },
      },
      {
        signs: false,
        issuer: 'https://spotlight.example.com/api',
        signed: async () => {
          throw new Error('there is no key to sign with');
        },
        keys: async () => ({ keys: [] }),
      },
      this.#network(),
      {
        perSecond: 5,
        take: async (workspaceId) => {
          if (workspaceId !== 'workspace_1') {
            throw new Error('the limit of another workspace');
          }

          return (
            this.#turn === null ||
            this.#doing(this.#turn) !== 'goes out after too many others'
          );
        },
      },
      {
        within: async (workspaceId, work) => {
          if (workspaceId.value !== 'workspace_1') {
            throw new Error('the hosts of another workspace');
          }

          if (
            this.#turn !== null &&
            this.#doing(this.#turn) ===
              'goes out while the hosts of the workspace cannot be read'
          ) {
            throw new OutboundHostsUnreadError(
              workspaceId.value,
              'the database is away',
            );
          }

          return scopedTo(...IN_WORKSPACE).within(workspaceId, work);
        },
        withinFresh: async () => {
          throw new Error('nobody reads the hosts afresh here');
        },
      },
      clock,
      (url, init) => {
        if (typeof url !== 'string' || typeof init?.body !== 'string') {
          throw new Error('sent in another way');
        }

        return this.#fetched(url, init, init.body);
      },
    );
  }

  async #fetched(
    url: string,
    init: RequestInit,
    body: string,
  ): Promise<Response> {
    const { hostname, pathname } = new URL(url);
    const key = keyOf(hostname.split('.')[0]);
    const name = pathname.slice(1);
    const ms = init.signal ? TIMEOUTS.get(init.signal) : undefined;

    if (ms === undefined || init.redirect !== 'manual') {
      throw new Error('it would wait for ever, or go wherever it is sent');
    }

    this.#askedOf(key, name, 'request', ms);

    // As fetch does, which names the whole address when it refuses one.
    if (new Request(url, { ...init, signal: null }).method !== 'POST') {
      throw new Error('it is not posted');
    }
    guardSigned(key, headersOf(init), body);

    const does = this.#doing(key);
    const { ends, takes } = this.#answering(key, name, ms);

    const answer = ANSWERS[does];

    if (answer) {
      return answer(headersOf(init));
    }

    if (ends === 'denied') {
      return new Response('{"deny":" no "}', { status: 200 });
    }

    if (ends === 'done') {
      return new Response('{"allow":true}', { status: 200 });
    }

    if (takes === 'all its time') {
      throw new DOMException('timed out', 'TimeoutError');
    }

    return new Response('', { status: 503 });
  }

  #network(): NetworkCallsPort {
    return {
      queue: async (workspaceId, request, expiresAt) => {
        const { hostname, pathname } = new URL(request.url);
        const key = keyOf(hostname.split('.')[0]);

        if (
          workspaceId !== 'workspace_1' ||
          expiresAt.getTime() !== this.now + request.timeoutMs
        ) {
          throw new Error('for another workspace, or for another time');
        }

        if (
          !['spotlight-callback-token', 'webhook-signature'].every((each) =>
            request.confidentialHeaders.includes(each),
          )
        ) {
          throw new Error('nobody says what must not be stored');
        }

        this.#askedOf(key, pathname.slice(1), 'network', request.timeoutMs);
        guardSigned(
          key,
          request.headers,
          Buffer.from(request.body).toString('utf8'),
        );
        const callId = `call_${this.#calls.size}`;
        this.#calls.set(callId, { key, timeoutMs: request.timeoutMs });

        return callId;
      },
      stateOf: async () => {
        throw new Error('nobody comes back to a call before an event');
      },
      answered: async (callId, until): Promise<NetworkCallState> => {
        const call = this.#calls.get(callId);

        if (!call || until.getTime() !== this.now + call.timeoutMs) {
          throw new Error(`no such call as ${callId} until then`);
        }

        const { takes } = this.#answering(call.key, 'first', call.timeoutMs);

        if (takes === 'all its time') {
          return { kind: 'expired', claimed: false };
        }

        const does = this.#doing(call.key);
        const isReached = does !== 'cannot be reached from the network';
        const body =
          does === 'sends our token back from the network'
            ? JSON.stringify({ got: callbackOf(call.key) })
            : (NETWORK_ANSWERS[does] ?? '{}');

        return {
          kind: 'answered',
          response: {
            status: isReached ? 200 : 0,
            headers: {},
            body: new TextEncoder().encode(body),
            mayBeCut: body.length >= HOST_SENDS_BYTES,
            ms: 5,
            error:
              does === 'answers from the network with an error'
                ? 'it could not be read'
                : isReached
                  ? null
                  : 'nothing answered there',
          },
        };
      },
    };
  }

  #resolved(key: Key): ResolvedTool | null {
    const does = this.#doing(key);

    if (does === 'calls a tool that nobody offers any more') {
      return null;
    }

    return partial<ResolvedTool>({
      integration: DESK,
      provided: lookOf(key),
      injectedSecrets: [],
      defaultFor: () => undefined,
      attempt: async (inputs, _auth, ms): Promise<CallAttempt> => {
        if (inputs.asked !== key || ms === null) {
          throw new Error('called for another hook, or for ever');
        }

        this.#askedOf(key, 'first', 'call', ms);
        this.#answering(key, 'first', ms);

        if (does === 'calls a tool that breaks') {
          throw new Error('the client broke');
        }

        if (does === 'calls a tool that takes too long') {
          return { kind: 'timed-out', late: Promise.resolve(null) };
        }

        return does === 'calls a tool that refuses'
          ? {
              kind: 'failed',
              fact: {
                kind: 'upstream',
                status: 403,
                transient: false,
                reason: 'may not',
              },
              usage: null,
            }
          : // Only an endpoint denies: what a tool puts out is no answer to the event.
            { kind: 'answered', output: { deny: 'no' }, usage: null };
      },
    });
  }
}

const structuredCloneOf = (
  definition: StoredHookDefinition,
): StoredHookDefinition => ({
  ...definition,
  document: structuredClone(definition.document),
});

const guardSigned = (
  key: Key,
  headers: Readonly<Record<string, string>>,
  body: string,
): void => {
  const signed = createHmac(
    'sha256',
    Buffer.from(secretOf(key).revealed().replace('whsec_', ''), 'base64'),
  )
    .update(`${headers['webhook-id']}.${headers['webhook-timestamp']}.${body}`)
    .digest('base64');

  if (
    headers['webhook-signature'] !== `v1,${signed}` ||
    headers['spotlight-callback-token'] !== callbackOf(key)
  ) {
    throw new Error(`the request of ${key} is not signed with its secret`);
  }
};

// How long each signal waits, as nobody waits here.
const TIMEOUTS = new WeakMap<AbortSignal, number>();

vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
  const { signal } = new AbortController();
  TIMEOUTS.set(signal, ms);

  return signal;
});

// The secret as it is written and as it signs, and what goes only to the service.
const secretsOf = (key: Key): readonly string[] => [
  secretOf(key).revealed(),
  secretOf(key).revealed().replace('whsec_', ''),
  callbackOf(key),
  'v1,',
  PASSWORD,
  btoa(`user:${PASSWORD}`),
];

oracleProperty({
  id: 'hooks-before-events',
  law: {
    statement:
      'Before a tool is called, the hooks for that tool are asked in the order of their keys, as they were written when the call came. A hook whose condition fails, as over an input that is not there, or says neither true nor false, is asked if it blocks and not asked if it continues. Why it was asked is in its trace, and where it fails also in the log and in the denial. The call does not go on if the service of one of them denies it in a 2xx answer, with a deny that is anything but null, false or an empty text, whether the hook blocks or continues, or if one that blocks has no good answer: because of an error, a timeout, an answer that is longer than Spotlight reads or that it cannot read, something that keeps Spotlight from asking, or a definition or an event that it cannot read. After that nobody else is asked. In all other cases the call goes on. A hook that continues has the call go on after a failure, and its later steps are not taken. No hook waits longer than its own time and the time that whoever asks has left. The secret of a hook, its signature, its token to call back with and a password in its address are in nothing that is recorded, logged or answered.',
    authority:
      "hook-resource.response.dto.ts: 'What a failed step does to the event: continue lets it go on; block stops it' and 'How long each request may take, and a before-hook as a whole'. run-before-hooks.service.spec.ts, hook.vo.spec.ts ('denies what an endpoint denied', 'denies the event when a step fails and the hook blocks on failure') and hook-reply.vo.spec.ts ('denies only through a 2xx answer that says deny'). hook.runtime.spec.ts: 'has no answer for a hook that blocks where a name came that it cannot read'. hook-requests.spec.ts: 'keeps the signature and tokens out of the trace'.",
    limits:
      'Two hooks before one call of a tool, each with one of the behaviours in BEHAVIOURS and up to two steps, and the second one changed or deleted while the first is asked, with another call after that. Each has ten seconds. Three hooks of 30 seconds that share the minute, the first two of which let it go on or take all their time. Plain words, an empty body that was not compressed, a 204 and other keys than deny, such as Deny, let the call go on. So does a denial that is no field of the answer: in a list, in a text inside JSON, or in words without deny in quotes and a colon, such as a form or XML. How long an answer may be to the byte is in hook-requests.spec.ts and network-call.aggregate.spec.ts. For a request from the network, the token, the signature and the password of the address are stored in network_call until the call completes. A password of fewer than eight characters is taken out of addresses, but not out of an answer. Left out too: a hook for certain paths, as a call of a tool has none (hook-definitions-that-run), a condition that takes too long (run-before-hooks.service.spec.ts), OIDC tokens, a service that sends a secret back in another way than JSON and addresses write it, one inside the other or not (secrets-in-text.spec.ts), what is taken out of an answer from the network before it is stored (network-call.aggregate.spec.ts), replays, the other events, and what the callers do where the hooks cannot be read at all.',
  },
  owns: [
    'src/contexts/integrations/application/services/run-before-hooks.service.ts#RunBeforeHooks.decide',
    'src/contexts/integrations/domain/value-objects/hook.vo.ts#Hook.decisionOn',
    'src/contexts/integrations/domain/value-objects/hook.vo.ts#Hook.deadlineFrom',
    'src/contexts/integrations/domain/value-objects/hook-reply.vo.ts#HookReply.denyReason',
    'src/contexts/integrations/infrastructure/hooks/hook-requests.ts#HookRequests.sent',
  ],
  histories: [...HISTORIES],
  label: ({ a, b, c, within, meanwhile }) =>
    `a ${a.does} (${a.mode}); b ${b.does} (${b.mode});${c ? ` c ${c.does} (${c.mode}), 30 seconds each;` : ''} within ${within}; meanwhile ${meanwhile}`,
  resolve: (history: History) => history,
  model: expectedOf,
  driver: noting(async (history, observe) => {
    const world = new World(history);

    observe('decision', await world.decided());
    observe('asked', world.asked);
    observe('doubts', world.doubts);

    const told = JSON.stringify(world.told, (_key, each: unknown) =>
      each instanceof Error ? `${each.message} ${each.stack}` : each,
    );

    observe(
      'secrets told',
      (['a', 'b', 'c'] as const)
        .flatMap(secretsOf)
        .filter(
          (secret) => told.includes(secret) || inLetters(told).includes(secret),
        ),
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'decision',
      'it goes on only where every hook lets it',
      seen(observations, 'decision'),
      [expected.first, ...(expected.again ? [expected.again] : [])].map(
        (each) => each.decision,
      ),
    ) ??
    differs(
      'asked',
      'each is asked in turn, for the time that is left',
      seen(observations, 'asked'),
      expected.again
        ? [...expected.first.asked, 'again', ...expected.again.asked]
        : expected.first.asked,
    ) ??
    differs(
      'doubts',
      'people read why a hook was asked in doubt',
      seen(observations, 'doubts'),
      [...expected.first.doubts, ...(expected.again?.doubts ?? [])],
    ) ??
    differs(
      'secrets told',
      'nobody is told a secret',
      seen(observations, 'secrets told'),
      [],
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
      name: 'it is stopped where both let it go on',
      law: 'it goes on only where every hook lets it',
      history: { enumerated: 0 },
      corrupt: saying('decision', ['stopped by a']),
    },
    {
      name: 'nobody is asked',
      law: 'each is asked in turn, for the time that is left',
      history: { enumerated: 0 },
      corrupt: saying('asked', []),
    },
    {
      name: 'a hook is said to be in doubt where it is not',
      law: 'people read why a hook was asked in doubt',
      history: { enumerated: 0 },
      corrupt: saying('doubts', ['a in the trace']),
    },
    {
      name: 'a secret is told',
      law: 'nobody is told a secret',
      history: { enumerated: 0 },
      corrupt: saying('secrets told', ['v1,']),
    },
  ],
});
