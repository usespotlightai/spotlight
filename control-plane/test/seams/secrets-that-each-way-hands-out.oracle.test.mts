// Which secrets Spotlight hands out, where they may go and why not otherwise, by every way that asks for the same ones: egress of a run, a host, egress of a network call, a request of Spotlight itself, a tool call of a run, and the sandbox of a run.
//
//   two secrets in one header for one host                      // → the first goes out, the second not: a request can contain only one of them
//   the same two, while the first awaits a value                // → neither goes out, each with its own reason
//   one secret in ?key and one in ?KEY for one host             // → both go out, since a query parameter tells capitals apart
//   a host written API.Example.com                              // → a request to api.example.com gets the secret, one to eu.api.example.com not
//   a request to port 8443 of a bound host                   // → it gets no secret, and the reason names port 443
//   a secret bound to no host that allows the sandbox           // → the sandbox gets it, no request does
import type { InjectedSecrets } from '@secrets/application/contracts/injected-secrets.contract';
import type { FetchedSecrets } from '@secrets/application/contracts/run-secret-fetch.contract';
import type { SecretSealingPort } from '@secrets/application/ports/secret-sealing.port';
import { CallSecretFetches } from '@secrets/application/services/call-secret-fetches.service';
import { HostSecretFetches } from '@secrets/application/services/host-secret-fetches.service';
import { RunGrantsChanges } from '@secrets/application/services/run-grants-changes';
import { RunSecretFetches } from '@secrets/application/services/run-secret-fetches.service';
import { SandboxEnvReveals } from '@secrets/application/services/sandbox-env-reveals.service';
import { SealedSecrets } from '@secrets/application/services/sealed-secrets';
import { SecretInjection } from '@secrets/application/services/secret-injection.service';
import { Secret } from '@secrets/domain/aggregates/secret.aggregate';
import { SecretId } from '@secrets/domain/value-objects/secret-id.vo';
import { SecretUses } from '@secrets/domain/value-objects/secret-uses.vo';
import {
  fetchedFor,
  BY,
  definition,
  InMemoryGrants,
  InMemorySecrets,
  NOW,
  RecordingLogger,
  WORKSPACE,
} from '@secrets/testing/secrets.fakes.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const ELSEWHERE = WorkspaceId.of('ws_2');

interface Place {
  readonly host: 'api.example.com' | 'mcp.example.com';
  readonly location: 'header' | 'query';
  readonly name: string;
  readonly prefix: string;
}

interface Settings {
  readonly name: string;
  readonly in: 'the workspace' | 'another workspace' | 'no workspace';
  readonly value: string | null;
  readonly sandbox: 'stand-in' | 'env';
  readonly places: readonly Place[];
  // As a person wrote the places, where that differs.
  readonly written?: { host: string; name: string; prefix: string }[];
}

const place = (
  host: Place['host'],
  name = 'authorization',
  prefix = '',
  location: Place['location'] = 'header',
): Place => ({ host, location, name, prefix });

const API = 'api.example.com';
const MCP = 'mcp.example.com';

const secret = (
  name: string,
  places: readonly Place[],
  over: Partial<Settings> = {},
): Settings => ({
  name,
  in: 'the workspace',
  value: `made-up value of ${name}`,
  sandbox: 'stand-in',
  places,
  ...over,
});

const SECRETS: readonly Settings[] = [
  secret('PLAIN', [place(API)]),
  secret('SAME_HEADER', [place(API, 'authorization', 'Bearer ')], {
    sandbox: 'env',
    written: [
      { host: ' API.Example.com', name: 'Authorization', prefix: 'Bearer ' },
    ],
  }),
  secret('TWO_HOSTS', [place(API), place(MCP)], { sandbox: 'env' }),
  secret('OTHER_HOST', [place(MCP)]),
  secret('IN_QUERY', [place(API, 'key', '', 'query')]),
  secret('IN_QUERY_CAPITALS', [place(API, 'KEY', '', 'query')]),
  secret('HEADER_KEY', [place(API, 'key')]),
  secret('AWAITING', [place(API)], { value: null }),
  secret('AWAITING_UNBOUND', [], { value: null, sandbox: 'env' }),
  secret('TWO_LINES', [place(API, 'key')], {
    value: 'made-up line one\nmade-up line two',
    sandbox: 'env',
  }),
  secret('UNBOUND', [], { sandbox: 'env' }),
  secret('SHORT', [place(MCP)], { value: 'abc', sandbox: 'env' }),
  secret('MISSING', [], { in: 'no workspace' }),
  secret('ELSEWHERE', [place(API)], { in: 'another workspace' }),
];

type History = readonly Settings[];

const HISTORIES: readonly History[] = SECRETS.flatMap((first) => [
  [first],
  ...SECRETS.flatMap((second) => [
    [first, second],
    ...SECRETS.map((third) => [first, second, third]),
  ]),
]);

// The host of a binding that a request goes to, and whether it goes to another port than 443 there.
interface Goal {
  readonly host: Place['host'];
  readonly isOtherPort: boolean;
}

const on443 = (host: Place['host']): Goal => ({ host, isOtherPort: false });

const onAnotherPort = (host: Place['host']): Goal => ({
  host,
  isOtherPort: true,
});

const ADDRESSES: Readonly<Record<string, Goal | null>> = {
  'https://api.example.com/v1?key=1': on443(API),
  'https://API.Example.COM:443/v1': on443(API),
  'https://mcp.example.com/': on443(MCP),
  'https://api.example.com:8443/v1': onAnotherPort(API),
  'https://api.example.com:80/v1': onAnotherPort(API),
  'https://MCP.example.com:4430/': onAnotherPort(MCP),
  'http://api.example.com/v1': null,
  'http://api.example.com:443/v1': null,
  'https://eu.api.example.com:8443/': null,
  'https://example.com/': null,
  'https://eu.api.example.com/': null,
  'https://api.example.com.example.net/': null,
  'https://api.example.com@example.net/': null,
};

const TOOL_CALLS: Readonly<Record<string, Goal>> = {
  'https://api.example.com/': on443(API),
  'https://mcp.example.com/': on443(MCP),
  'https://api.example.com:8443/': onAnotherPort(API),
};

const REASONS = [
  ['not found', /^Secret (\w+) not found\./],
  ['not bound', /^Secret (\w+) is not bound to /],
  ['only on port 443', /^Secret (\w+) is bound to \S+, but only on port 443\./],
  ['only one of them', /^Secrets (\w+) and \w+ are both injected in /],
  ['no value', /^Secret (\w+) has no value\./],
  ['more than one line', /^Secret (\w+) contains more than one line\./],
  ['no sandbox', /^Secret (\w+) does not allow its value in a sandbox\./],
  ['not for a sandbox', /^The value of secret (\w+) must have at least 8 /],
  ['no grant', /^Run has no grant for secret (\w+)\./],
] as const;

type Reason = (typeof REASONS)[number][0];

// What goes out for one secret, or why nothing does.
type Answer = readonly string[] | Reason;

type Answers = Readonly<Record<string, Answer>>;

interface Handed {
  readonly run: Answers;
  readonly host: Answers;
  readonly call: Answers;
  // Per address: what is injected, or the secret that keeps the request back and why.
  readonly requests: Readonly<Record<string, readonly string[]>>;
  readonly standIns: Readonly<Record<string, readonly string[]>>;
  // Per secret and address, for a tool call of the run whose egress fetched them.
  readonly toolCalls: Readonly<Record<string, readonly string[]>>;
  readonly sandbox: Answers;
}

const spelled = (at: Omit<Place, 'host'>, value: string): string =>
  `${at.location} ${at.name}: ${at.prefix}${value}`;

const clash = (one: Place, other: Place): boolean =>
  one.host === other.host &&
  one.location === other.location &&
  one.name === other.name;

const isHere = (each: Settings): boolean => each.in === 'the workspace';

const missingValue = ({ value }: Settings): Reason | null =>
  value === null
    ? 'no value'
    : value.includes('\n')
      ? 'more than one line'
      : null;

const once = (asked: History): History => [...new Set(asked)];

const toEgress = (asked: History): Answers => {
  const taken: Place[] = [];

  return Object.fromEntries(
    once(asked).map((each): [string, Answer] => {
      if (!isHere(each)) {
        return [each.name, 'not found'];
      }
      if (each.places.length === 0) {
        return [each.name, 'not bound'];
      }
      if (each.places.some((at) => taken.some((other) => clash(at, other)))) {
        return [each.name, 'only one of them'];
      }
      // A secret that has no value keeps its place, so that setting the value later changes nothing for the others.
      taken.push(...each.places);

      return [
        each.name,
        missingValue(each) ??
          each.places.map(
            (at) => `${at.host} ${spelled(at, each.value ?? '')}`,
          ),
      ];
    }),
  );
};

const requestTo = (
  goal: Goal | null,
  asked: History,
  standIn: boolean,
): readonly string[] => {
  const gone = once(asked).find((each) => !isHere(each));

  if (gone) {
    return [gone.name, 'not found'];
  }

  const taken: Place[] = [];
  const injected: string[] = [];

  for (const each of once(asked)) {
    const at = each.places.find((one) => one.host === goal?.host);

    if (!at) {
      return [each.name, 'not bound'];
    }
    if (goal?.isOtherPort) {
      return [each.name, 'only on port 443'];
    }
    if (taken.some((other) => clash(at, other))) {
      return [each.name, 'only one of them'];
    }
    const because = standIn ? null : missingValue(each);
    if (because) {
      return [each.name, because];
    }
    taken.push(at);
    injected.push(
      spelled(
        at,
        standIn ? `spotlight-egress:${each.name}` : (each.value ?? ''),
      ),
    );
  }

  return injected;
};

const toSandbox = (each: Settings): Answer => {
  if (!isHere(each)) {
    return 'not found';
  }
  if (each.sandbox !== 'env') {
    return 'no sandbox';
  }
  if (each.value === null) {
    return 'no value';
  }

  return each.value.length < 8 ? 'not for a sandbox' : [each.value];
};

const overAddresses = <T,>(
  of: (goal: Goal | null) => T,
): Readonly<Record<string, T>> =>
  Object.fromEntries(
    Object.entries(ADDRESSES).map(([url, goal]) => [url, of(goal)]),
  );

const expectedOf = (asked: History): Handed => {
  const egress = toEgress(asked);

  return {
    run: egress,
    host: egress,
    call: egress,
    requests: overAddresses((goal) => requestTo(goal, asked, false)),
    standIns: overAddresses((goal) => requestTo(goal, asked, true)),
    toolCalls: Object.fromEntries(
      once(asked).flatMap((each) =>
        Object.entries(TOOL_CALLS).map(([url, goal]) => {
          const alone = requestTo(goal, [each], false);
          const isServed =
            !goal.isOtherPort &&
            each.places.some((at) => at.host === goal.host);

          return [
            `${each.name} to ${url}`,
            isHere(each) && isServed && egress[each.name] === 'only one of them'
              ? [each.name, 'no grant']
              : alone,
          ];
        }),
      ),
    ),
    sandbox: Object.fromEntries(
      once(asked).map((each) => [each.name, toSandbox(each)]),
    ),
  };
};

const reasonOf = (message: string): readonly [string, Reason] => {
  for (const [reason, said] of REASONS) {
    const named = said.exec(message)?.[1];

    if (named !== undefined) {
      return [named, reason];
    }
  }

  throw new Error(`A refusal with a reason nobody knows: ${message}`);
};

const sealing: SecretSealingPort = {
  recipientOf: (key) => ({ key }),
  seal: (value, { key }, { subject, secretName }) =>
    `for ${key}, ${subject}, ${secretName}: ${value.revealed()}`,
};

const store = async (): Promise<InMemorySecrets> => {
  const secrets = new InMemorySecrets();

  // Every name of the workspace is in another one too, with another value.
  for (const workspaceId of [WORKSPACE, ELSEWHERE]) {
    for (const each of SECRETS) {
      if (
        each.in === 'no workspace' ||
        (each.in === 'another workspace' && workspaceId === WORKSPACE)
      ) {
        continue;
      }

      const id = SecretId.of(`${workspaceId.value}_${each.name}`);
      const value =
        workspaceId === WORKSPACE ? each.value : 'a value of another workspace';
      const valueVersion = value === null ? null : 1;

      // The value comes first, so that it can be one that a bound secret or one for a sandbox does not take any more.
      await secrets.save(
        Secret.create(
          definition({ name: each.name, bindings: [], value, valueVersion }),
          { id, workspaceId, by: BY, at: NOW },
        ),
      );
      const stored = present(await secrets.withId(id));
      const settled = stored.update(
        definition({
          name: each.name,
          bindings: [...(each.written ?? each.places)],
          sandbox: each.sandbox,
          value,
          valueVersion,
        }),
        BY,
        NOW,
        SecretUses.none(),
      );

      if (settled !== stored) {
        await secrets.save(settled);
      }
    }
  }

  return secrets;
};

const STORED = store();

const answersOf = (
  { secrets, denied }: FetchedSecrets,
  subject: string,
): Answers => {
  const answers: Record<string, string[] | Reason> = {};

  for (const each of secrets) {
    const sealedFor = `for key, ${subject}, ${each.secret}: `;

    if (!each.sealed.startsWith(sealedFor)) {
      throw new Error(`${each.secret} is sealed for somebody else`);
    }

    const before = answers[each.secret];
    const sent = `${each.host} ${each.location} ${each.name}: ${each.prefix}${each.sealed.slice(sealedFor.length)}`;

    answers[each.secret] = Array.isArray(before) ? [...before, sent] : [sent];
  }

  for (const each of denied) {
    const [named, reason] = reasonOf(each.reason);

    if (named !== each.secret || each.secret in answers) {
      throw new Error(`${each.secret} is denied for ${named}, or also given`);
    }

    answers[each.secret] = reason;
  }

  return answers;
};

const sentBy = async (
  asking: Promise<InjectedSecrets>,
): Promise<readonly string[]> => {
  try {
    return (await asking).injected.map((each) =>
      spelled(
        { location: each.location, name: each.name, prefix: '' },
        each.value.revealed(),
      ),
    );
  } catch (error) {
    if (error instanceof Error) {
      return reasonOf(error.message);
    }
    throw error;
  }
};

const handed = async (asked: History): Promise<Handed> => {
  const secrets = await STORED;
  const grants = new InMemoryGrants();
  const changes = new RunGrantsChanges(grants);
  const sealed = new SealedSecrets(secrets, sealing);
  const logger = new RecordingLogger();
  const injection = new SecretInjection(grants, changes, secrets);
  const workspaceId = WORKSPACE.value;
  const names = asked.map((each) => each.name);
  const asking = { workspaceId, secrets: names, recipient: 'key' };
  const run = { workspaceId, runId: 'run_1', attempt: 1 };

  const fetched = await fetchedFor(
    new RunSecretFetches(changes, secrets, sealing),
    {
      ...run,
      injectedSecrets: names,
      recipient: 'key',
      sharedEgress: null,
    },
  );
  const requests: Record<string, readonly string[]> = {};
  const standIns: Record<string, readonly string[]> = {};
  const toolCalls: Record<string, readonly string[]> = {};

  for (const url of Object.keys(ADDRESSES)) {
    const request = { workspaceId, secrets: names, url };

    requests[url] = await sentBy(injection.forSpotlight(request));
    standIns[url] = await sentBy(injection.standInsFor(request));
  }

  for (const name of new Set(names)) {
    for (const url of Object.keys(TOOL_CALLS)) {
      toolCalls[`${name} to ${url}`] = await sentBy(
        injection.forRun({ ...run, secrets: [name], url }),
      );
    }
  }

  const revealed = await new SandboxEnvReveals(secrets, logger).reveal({
    workspaceId,
    runId: 'run_1',
    sandboxEnv: [...new Set(names)].map((name) => ({
      variable: `ENV_${name}`,
      secret: name,
    })),
  });

  const sandbox: Record<string, Answer> = {};

  for (const each of revealed.variables) {
    sandbox[each.name.slice('ENV_'.length)] = [each.value.revealed()];
  }

  for (const each of revealed.denied) {
    const [name, reason] = reasonOf(each.reason);

    sandbox[name] = reason;
  }

  return {
    run: answersOf(fetched, 'run_1'),
    host: answersOf(
      await new HostSecretFetches(sealed, logger).sealedForHost(asking),
      '',
    ),
    call: answersOf(
      await new CallSecretFetches(sealed, logger).sealedForCall({
        ...asking,
        callId: 'call_1',
      }),
      'call_1',
    ),
    requests,
    standIns,
    toolCalls,
    sandbox,
  };
};

const LAWS = {
  run: 'what the egress of a run gets',
  host: 'what a host gets',
  call: 'what the egress of a network call gets',
  requests: 'what Spotlight injects in its own request',
  standIns: 'which stand-ins Spotlight puts in a request',
  toolCalls: 'what Spotlight injects in a tool call of the run',
  sandbox: 'what the sandbox gets',
} as const satisfies Record<keyof Handed, string>;

const WAYS = [
  'run',
  'host',
  'call',
  'requests',
  'standIns',
  'toolCalls',
  'sandbox',
] as const satisfies readonly (keyof Handed)[];

const at = (...names: readonly string[]): number =>
  HISTORIES.findIndex(
    (asked) => asked.map((each) => each.name).join() === names.join(),
  );

oracleProperty({
  id: 'secrets-that-each-way-hands-out',
  law: {
    statement:
      'For the same secrets of a workspace, the egress of a run, a host and the egress of a network call get the same ones, for the same hosts, in the same header or query parameter, and the same reason for each of the others. A secret goes to exactly the hosts it is bound to, over https on port 443, whatever the case the host was written in, and never to a host above, below or beside one of them. For another port of a bound host the reason names port 443. Of two secrets in the same place of a request to the same host only the first goes out, also when that one has no value yet. A header is the same in any case, a query parameter is not. A secret that is not in the workspace is not found, one with no host is not bound, one with no value says so, and one of more than one line is not sent. A request of Spotlight itself has all the secrets it asks for or none, and names the first that keeps it back; the stand-ins go to the same places. A tool call of a run gets what the egress of that run got, for that host. The sandbox of a run gets the value of a secret that allows it, whatever hosts the secret is bound to, when the value has at least 8 characters.',
    authority:
      "secret.aggregate.spec.ts: 'is granted for each host it is bound to, for that run alone', 'is granted for no host when bound to no host', 'is never injected over plain http, even to its host', 'is injected over https with port 443 written out', 'is never injected on another port of its host, and says what to do' and 'gives a sandbox a value only when the secret allows it and the value fits the sandbox'. run-secret-fetches.service.spec.ts: 'denies what it cannot grant, a secret that awaits a value too, says why, and grants the rest' and 'denies, and grants nothing of, a secret injected in the same header for the same host as one before it'. call-secret-fetches.service.spec.ts: 'says why it seals no secret that is missing, bound nowhere, more than one line, or awaiting a value'. secret-injection.service.spec.ts: 'rejects two secrets injected in one header for one host', 'injects nothing of another workspace' and 'injects a secret granted to the run for a host it is bound to'. sandbox-env-reveals.service.spec.ts: 'denies a secret that does not allow the sandbox, one without a value and one the workspace does not have'. That a secret with no value keeps its place, and that the three ways agree, is written nowhere: it is what the code does.",
    limits:
      'Up to three of fourteen secrets, asked for in every order, also the same one again. The secrets do not change meanwhile. The addresses are thirteen, and those of a tool call three. Egress gets hosts and no port, and that it sends a secret only to port 443 is not checked here. The value that a host has itself (a harness key) is not here, and neither is what egress does with what it gets, the permission of the operator (pools-that-take-secrets), which runner asks (runner-that-gets-the-secrets), a value that cannot be decrypted, or the row lock and encryption of the database. The repositories are in memory.',
  },
  owns: [
    'src/contexts/secrets/application/services/run-secret-fetches.service.ts#RunSecretFetches.fetchSecrets',
    'src/contexts/secrets/application/services/sealed-secrets.ts#SealedSecrets.of',
    'src/contexts/secrets/application/services/host-secret-fetches.service.ts#HostSecretFetches.sealedForHost',
    'src/contexts/secrets/application/services/call-secret-fetches.service.ts#CallSecretFetches.sealedForCall',
    'src/contexts/secrets/application/services/secret-injection.service.ts#SecretInjection.forSpotlight',
    'src/contexts/secrets/application/services/secret-injection.service.ts#SecretInjection.standInsFor',
    'src/contexts/secrets/application/services/secret-injection.service.ts#SecretInjection.forRun',
    'src/contexts/secrets/application/services/sandbox-env-reveals.service.ts#SandboxEnvReveals.reveal',
    'src/contexts/secrets/application/services/denied-secrets.ts#deniedFor',
    'src/contexts/secrets/domain/value-objects/secret-targets.vo.ts#SecretTargets.claim',
    'src/contexts/secrets/domain/value-objects/secret-target.vo.ts#SecretTarget.of',
    'src/contexts/secrets/domain/value-objects/bound-host.vo.ts#BoundHost.of',
    'src/contexts/secrets/domain/value-objects/bound-host.vo.ts#BoundHost.serves',
    'src/contexts/secrets/domain/value-objects/secret-bindings.vo.ts#SecretBindings.forUrl',
    'src/contexts/secrets/domain/aggregates/secret.aggregate.ts#Secret.grantTo',
    'src/contexts/secrets/domain/aggregates/secret.aggregate.ts#Secret.sandboxValue',
  ],
  histories: HISTORIES,
  label: (asked: History) => asked.map((each) => each.name).join(', '),
  model: expectedOf,
  driver: noting(async (asked, observe) => {
    const got = await handed(asked);

    for (const way of WAYS) {
      observe(way, got[way]);
    }
  }),
  check: (_asked, observations, expected): Verdict => {
    const error = differs(
      'error',
      'no errors',
      seen(observations, 'error'),
      null,
    );

    if (error) {
      return error;
    }

    for (const way of WAYS) {
      const other = differs(
        way,
        LAWS[way],
        seen(observations, way),
        expected[way],
      );

      if (other) {
        return other;
      }
    }

    return pass;
  },
  calibrations: [
    {
      name: 'a host gets the second of two secrets in one header',
      law: LAWS.host,
      history: { enumerated: at('PLAIN', 'SAME_HEADER') },
      corrupt: saying('host', {
        PLAIN: [`${API} header authorization: made-up value of PLAIN`],
        SAME_HEADER: [
          `${API} header authorization: Bearer made-up value of SAME_HEADER`,
        ],
      }),
    },
    {
      name: 'the sandbox gets a secret that does not allow it',
      law: LAWS.sandbox,
      history: { enumerated: at('PLAIN') },
      corrupt: saying('sandbox', { PLAIN: ['made-up value of PLAIN'] }),
    },
    {
      name: 'a secret that awaits a value is not found',
      law: LAWS.run,
      history: { enumerated: at('AWAITING') },
      corrupt: saying('run', { AWAITING: 'not found' }),
    },
  ],
});
