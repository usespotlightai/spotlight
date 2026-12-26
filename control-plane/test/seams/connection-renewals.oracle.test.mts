// The tokens of one connection, at a service that gives a new refresh key each time or keeps the first, while calls and the pass that refreshes ahead of time renew it, the service answers late or not at all, and a person disconnects it or connects it again.
//
//   a call is refused; a call is refused; the service renews; 1 s passes   // → one renewal, and both calls get its token
//   a call is refused; 31 s pass; a call is refused; the first answer is an outage; a call is refused
//     // → the key goes out twice and not three times, as the second call still holds the renewal
import type { DefinedIntegrationsPort } from '@integrations/application/ports/defined-integrations.port';
import type {
  IntegrationRuntimePort,
  RefreshResult,
} from '@integrations/application/ports/integration-runtime.port';
import { ConnectionRefresh } from '@integrations/application/services/connection-refresh.service';
import { IntegrationConnection } from '@integrations/domain/aggregates/integration-connection.aggregate';
import { AccessToken } from '@integrations/domain/value-objects/access-token.vo';
import { ConnectionOwner } from '@integrations/domain/value-objects/connection-owner.vo';
import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import { OAuthTokens } from '@integrations/domain/value-objects/oauth-tokens.vo';
import { OAuth2ClientId } from '@integrations/domain/value-objects/oauth2-client-id.vo';
import { InMemoryIntegrationConnections } from '@integrations/integrations.connections.fake-spec';
import {
  agreedAsStored,
  goingTo,
} from '@integrations/integrations.tokens.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const STEPS = [
  'a call is refused',
  'a call with the first token is refused',
  'the pass comes by',
  'the first answer renews',
  'the first answer refuses',
  'the first answer is an outage',
  'the last answer renews',
  '1 s passes',
  '31 s pass',
  'disconnected',
  'connected again',
] as const;

// The last one only begins a history.
type Step = (typeof STEPS)[number] | 'the service keeps its keys';

type Answer = 'renews' | 'refuses' | 'outage';

const ANSWERS: Partial<Record<Step, readonly ['first' | 'last', Answer]>> = {
  'the first answer renews': ['first', 'renews'],
  'the first answer refuses': ['first', 'refuses'],
  'the first answer is an outage': ['first', 'outage'],
  'the last answer renews': ['last', 'renews'],
};

const SECONDS: Partial<Record<Step, number>> = {
  '1 s passes': 1,
  '31 s pass': 31,
};

// A call gets a token or none, or the outage itself. The pass gets nothing.
type Got = number | 'none' | 'outage' | 'waits';

interface Lived {
  // The numbers of the refresh keys, in the order they went to the service.
  readonly sent: readonly number[];
  readonly calls: readonly Got[];
  readonly stored: { readonly token: number; readonly usable: boolean } | null;
}

// A call that waits looks again four times a second, for 30 seconds.
const LOOKS_EACH_SECOND = 4;
const LEASE_LOOKS = 30 * LOOKS_EACH_SECOND;

interface Held {
  token: number;
  key: number;
  usable: boolean;
  renewal: { by: number; until: number } | null;
}

interface Sending {
  readonly by: number;
  readonly token: number;
  readonly key: number;
  readonly call: number | null;
}

const byRule = (steps: readonly Step[]): Lived => {
  let now = 0;
  let newest = 1;
  let renewals = 0;
  let held: Held | null = { token: 1, key: 1, usable: true, renewal: null };
  const keeps = steps.includes('the service keeps its keys');
  const sent: number[] = [];
  const calls: Got[] = [];
  const sending: Sending[] = [];
  let waiting: { call: number; refused: number; until: number }[] = [];

  const renews = (stored: Held, call: number | null): void => {
    renewals += 1;
    stored.renewal = { by: renewals, until: now + LEASE_LOOKS };
    sent.push(stored.key);
    sending.push({
      by: renewals,
      token: stored.token,
      key: stored.key,
      call,
    });
  };

  // What a call whose token was refused does next, or that it still waits.
  const looks = (call: number, refused: number): Got => {
    if (!held?.usable) {
      return 'none';
    }

    if (held.token !== refused) {
      return held.token;
    }

    if (!held.renewal || held.renewal.until <= now) {
      renews(held, call);
    }

    return 'waits';
  };

  const refusedCall = (refused: number): void => {
    const call = calls.push('waits') - 1;
    const before = sending.length;

    calls[call] = looks(call, refused);

    if (calls[call] === 'waits' && sending.length === before) {
      waiting.push({ call, refused, until: now + LEASE_LOOKS });
    }
  };

  const answered = (which: 'first' | 'last', answer: Answer): void => {
    const one = which === 'first' ? sending.shift() : sending.pop();

    if (!one) {
      return;
    }

    const stored = held?.key === one.key ? held : null;
    const holds = stored?.renewal?.by === one.by;
    let got: Got = 'none';

    if (answer === 'renews') {
      newest += 1;
      got = newest;

      if (stored) {
        held = {
          token: newest,
          key: keeps ? stored.key : newest,
          usable: true,
          renewal: null,
        };
      }
    } else if (answer === 'refuses') {
      const othersTurn = !!stored?.renewal && stored.renewal.until > now;

      if (stored && (holds || (!othersTurn && stored.token === one.token))) {
        stored.usable = false;
        stored.renewal = null;
      }
    } else {
      got = 'outage';

      if (stored && holds) {
        stored.renewal = null;
      }
    }

    if (one.call !== null) {
      calls[one.call] = got;
    }
  };

  for (const step of steps) {
    const answer = ANSWERS[step];

    if (answer) {
      answered(...answer);
    } else if (step === 'a call is refused') {
      if (held?.usable) {
        refusedCall(held.token);
      }
    } else if (step === 'a call with the first token is refused') {
      refusedCall(1);
    } else if (step === 'the pass comes by') {
      // Only the first token is near its end.
      if (
        held?.usable &&
        held.token === 1 &&
        (!held.renewal || held.renewal.until <= now)
      ) {
        renews(held, null);
      }
    } else if (step === 'disconnected') {
      held = null;
    } else if (step === 'connected again') {
      newest += 1;
      held = { token: newest, key: newest, usable: true, renewal: null };
    }

    for (
      let look = 0;
      look < (SECONDS[step] ?? 0) * LOOKS_EACH_SECOND;
      look++
    ) {
      now += 1;
      const still: typeof waiting = [];

      for (const each of waiting) {
        const before = sending.length;
        const got = now > each.until ? 'none' : looks(each.call, each.refused);

        calls[each.call] = got;

        if (got === 'waits' && sending.length === before) {
          still.push(each);
        }
      }
      waiting = still;
    }
  }

  return {
    sent,
    calls,
    stored: held && { token: held.token, usable: held.usable },
  };
};

const NOW = new Date('2026-12-01T10:00:00.000Z');
const TEAM = TeamId.of('team_1');
const LINEAR = IntegrationKey.of('linear');
const TEAMS = ConnectionOwner.team();
const TOKEN_URL = 'https://api.linear.app/oauth/token';
const AGREED = goingTo('https://api.linear.app').refreshingAt(TOKEN_URL);

const tokensNumbered = (
  number: number,
  minutes: number,
  key: string | null = `key-${number}`,
): OAuthTokens =>
  OAuthTokens.of({
    accessToken: `token-${number}`,
    refreshToken: key,
    expiresAt: new Date(NOW.getTime() + minutes * 60_000),
  });

const numberOf = (text: string): number => Number(text.split('-')[1]);

const settled = (): Promise<void> =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

const lived = async (steps: readonly Step[]): Promise<Lived> => {
  let now = NOW.getTime();
  let newest = 1;
  const keeps = steps.includes('the service keeps its keys');
  const connections = new InMemoryIntegrationConnections();
  const sent: number[] = [];
  const calls: Got[] = [];
  const asked: ((answer: Answer) => void)[] = [];
  let waiting: (() => void)[] = [];
  const current = () => connections.of(TEAM, LINEAR, TEAMS);
  const refresh = new ConnectionRefresh(
    connections,
    partial<DefinedIntegrationsPort>({ ofTeam: async () => [] }),
    partial<IntegrationRuntimePort>({
      refresh: (_definitions, _owner, _integration, key) =>
        new Promise<RefreshResult>((resolve, reject) => {
          sent.push(numberOf(key.value));
          asked.push((answer) => {
            if (answer === 'outage') {
              reject(new Error('outage'));
            } else if (answer === 'refuses') {
              resolve({ kind: 'failed' });
            } else {
              newest += 1;
              resolve({
                kind: 'refreshed',
                tokens: keeps
                  ? tokensNumbered(newest, 60, null)
                  : tokensNumbered(newest, 60),
                tokenUrl: TOKEN_URL,
              });
            }
          });
        }),
    }),
    { now: () => new Date(now), sleep: async () => {} },
    {
      for: () =>
        new Promise((resolve) => {
          waiting.push(resolve);
        }),
    },
    agreedAsStored,
  );
  const connect = (minutes: number) =>
    IntegrationConnection.connectFrom({
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TEAM,
      integration: LINEAR,
      owner: TEAMS,
      client: OAuth2ClientId.of('client_1'),
      tokens: tokensNumbered(newest, minutes),
      agreed: AGREED,
      // Never two at the very same time.
      at: new Date(now + newest),
    });
  const refusedCall = (token: AccessToken): void => {
    const call = calls.push('waits') - 1;

    refresh.afterUnauthorized(TEAM, LINEAR, TEAMS, token).then(
      (got) => {
        calls[call] = got ? numberOf(got.access.value) : 'none';
      },
      (error: unknown) => {
        calls[call] =
          error instanceof Error && error.message === 'outage'
            ? 'outage'
            : 'none';
        if (calls[call] !== 'outage') {
          throw error;
        }
      },
    );
  };

  await connections.save(connect(4));

  for (const step of steps) {
    const answer = ANSWERS[step];
    const stored = await current();

    if (answer) {
      (answer[0] === 'first' ? asked.shift() : asked.pop())?.(answer[1]);
    } else if (step === 'a call is refused') {
      if (stored?.usable) {
        refusedCall(stored.accessToken);
      }
    } else if (step === 'a call with the first token is refused') {
      refusedCall(AccessToken.of('token-1'));
    } else if (step === 'the pass comes by') {
      if (stored) {
        // RefreshConnections logs an outage and goes on.
        refresh.ahead(stored).catch(() => null);
      }
    } else if (step === 'disconnected') {
      if (stored) {
        await connections.remove(stored);
      }
    } else if (step === 'connected again') {
      newest += 1;
      await connections.save(
        stored
          ? stored.reconnectedWith(
              tokensNumbered(newest, 60),
              OAuth2ClientId.of('client_1'),
              AGREED,
              new Date(now + newest),
            )
          : connect(60),
      );
    }
    await settled();

    for (
      let look = 0;
      look < (SECONDS[step] ?? 0) * LOOKS_EACH_SECOND;
      look++
    ) {
      now += 1_000 / LOOKS_EACH_SECOND;
      const awake = waiting;

      waiting = [];
      for (const wake of awake) {
        wake();
        await settled();
      }
    }
  }

  const stored = await current();

  return {
    sent,
    calls,
    stored: stored && {
      token: numberOf(stored.accessToken.value),
      usable: stored.usable,
    },
  };
};

const KEEPS = 'the service keeps its keys';

// Two callers wait for the service, and the second one holds the renewal.
const TAKEN_OVER = [
  'a call is refused',
  '31 s pass',
  'a call is refused',
] as const;

oracleProperty({
  id: 'connection-renewals',
  law: {
    statement:
      'One caller at a time renews a connection, for 30 seconds: its refresh key goes to the service again only after an outage was the answer to the caller that holds the renewal, or once those 30 seconds are over. A call whose token the service refused gets the token that is stored if it is another one. Else it renews the token itself, or looks again for 30 seconds while somebody else does. It gets none if the service refuses the key or if there is no connection that can be used. What a renewal brings is stored only while the connection still has the key that was sent, so a connection that was made again keeps its own tokens, and one that is gone does not come back. New tokens for a key that is still stored count, however late they are, and make the connection good again. A refusal of the caller that holds the renewal means that the person is asked to connect again. A refusal of an earlier caller means it only if nobody else renews now and nobody did since. An outage changes nothing but that others may renew.',
    authority:
      "integration-connection.aggregate.spec.ts: 'is claimed for refresh by one caller until the lease runs out', 'knows whether the token the service did not accept is still the one it has', 'applies a refresh only to the refresh token it was made from', 'counts a refusal that comes late only if nobody else refreshes, and nobody did since', 'takes new tokens when connected again, clearing a failed refresh and a claim, and says so' and 'is unusable once its refresh failed'; integrations.connection-refresh.spec.ts, 'keeps a connection whose service is down, and refreshes it in a later pass' and 'leaves a connection that someone else refreshes to them'; oauth2-exchange.ts, 'An outage of the service is thrown, as the token may still be good.' That a call gets the token it renewed although the connection was made again or removed meanwhile, that only who holds a renewal gives it back, and which late refusals count, is the rule of this oracle.",
    limits:
      'One connection of a team, whose first token ends in four minutes, with a definition that does not change; connection-token-hosts has where tokens go. The service gives a new refresh key with each token, or keeps the first one and names none. Up to four steps after a first call. Where the service keeps its keys, up to three after a first call, or after a second one that took over. Every write reaches the database, and no other comes between what one caller reads and writes at once; integrations.connection-refresh.spec.ts has that.',
  },
  owns: [
    'src/contexts/integrations/application/services/connection-refresh.service.ts#ConnectionRefresh.afterUnauthorized',
    'src/contexts/integrations/application/services/connection-refresh.service.ts#ConnectionRefresh.ahead',
    'src/contexts/integrations/domain/aggregates/integration-connection.aggregate.ts#IntegrationConnection.claimRefresh',
    'src/contexts/integrations/domain/aggregates/integration-connection.aggregate.ts#IntegrationConnection.refreshReleasedBy',
    'src/contexts/integrations/domain/aggregates/integration-connection.aggregate.ts#IntegrationConnection.refreshedWith',
    'src/contexts/integrations/domain/aggregates/integration-connection.aggregate.ts#IntegrationConnection.refreshFailedFor',
    'src/contexts/integrations/domain/aggregates/integration-connection.aggregate.ts#IntegrationConnection.reconnectedWith',
  ],
  histories: [
    ...new Map(
      [
        ...sequences(STEPS, 4).map((steps): readonly Step[] => [
          'a call is refused',
          ...steps,
        ]),
        ...[
          [KEEPS, 'a call is refused'] as const,
          [KEEPS, ...TAKEN_OVER] as const,
        ].flatMap((beginning) =>
          sequences(STEPS, 3).map((steps): readonly Step[] => [
            ...beginning,
            ...steps,
          ]),
        ),
      ].map((steps) => [steps.join('; '), steps]),
    ).values(),
  ],
  label: (steps) => steps.join('; '),
  model: byRule,
  driver: noting(async (steps, observe) => {
    const { sent, calls, stored } = await lived(steps);

    observe('sent', sent);
    observe('calls', calls);
    observe('stored', stored);
  }),
  check: (_steps, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'sent',
      'one caller at a time renews it',
      seen(observations, 'sent'),
      expected.sent,
    ) ??
    differs(
      'calls',
      'each call gets the token there is',
      seen(observations, 'calls'),
      expected.calls,
    ) ??
    differs(
      'stored',
      'the newest tokens are stored',
      seen(observations, 'stored'),
      expected.stored,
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
      name: 'the key goes out twice',
      law: 'one caller at a time renews it',
      history: { enumerated: 0 },
      corrupt: saying('sent', [1, 1]),
    },
    {
      name: 'the call gets a token that nobody stored',
      law: 'each call gets the token there is',
      history: { enumerated: 0 },
      corrupt: saying('calls', [7]),
    },
    {
      name: 'the connection is gone',
      law: 'the newest tokens are stored',
      history: { enumerated: 0 },
      corrupt: saying('stored', null),
    },
  ],
});
