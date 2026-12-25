import { createHash } from 'node:crypto';

import type {
  TeamDirectoryPort,
  TeamProfile,
} from '@identity/application/ports/team-directory.port';
import { unscoped } from '@identity/application/ports/workspace-outbound-scope.fake-spec';
import { TokenHostNotAgreedError } from '@integrations/application/errors/token-host-not-agreed.error';
import type {
  DefinedIntegrationsPort,
  TeamDefinedIntegrations,
} from '@integrations/application/ports/defined-integrations.port';
import type {
  CallAuth,
  Credentials,
  IntegrationRuntimePort,
  ResolvedTool,
} from '@integrations/application/ports/integration-runtime.port';
import { noLookups } from '@integrations/application/ports/lookup-calls.fake-spec';
import type { LookupCallsPort } from '@integrations/application/ports/lookup-calls.port';
import { noFiles } from '@integrations/application/ports/notice-file-reader.fake-spec';
import type { OAuth2ClientsPort } from '@integrations/application/ports/oauth2-clients.port';
import type { CallAuthResolver } from '@integrations/application/services/call-auth-resolver.service';
import {
  LOOKUP_CALLS_PER_READ,
  LookupCalls,
} from '@integrations/application/services/lookup-calls.service';
import { ProcessDuePolls } from '@integrations/application/services/process-due-polls.service';
import { ActsAs } from '@integrations/domain/value-objects/acts-as.vo';
import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import type { Integration } from '@integrations/domain/value-objects/integration.vo';
import { ProvidedTool } from '@integrations/domain/value-objects/provided-tool.vo';
import { ToolBacking } from '@integrations/domain/value-objects/tool-backing.vo';
import { WorkDeliveryReactions } from '@integrations/infrastructure/acl/delivery-reactions.adapter';
import { CompiledIntegrationRuntime } from '@integrations/infrastructure/integrations/compiled-integration.runtime';
import { IntegrationReader } from '@integrations/infrastructure/integrations/integration.reader';
import type { OAuth2Exchange } from '@integrations/infrastructure/integrations/oauth2-exchange';
import type {
  HttpOutbound,
  OutboundResult,
} from '@integrations/infrastructure/outbound/http-outbound';
import { noNetwork } from '@integrations/infrastructure/outbound/network-outbound.fake-spec';
import { unlimited } from '@integrations/infrastructure/outbound/outbound-limits.fake-spec';
import { clientsFrom } from '@integrations/integrations.clients.fake-spec';
import {
  FakePollCursors,
  type PollState,
} from '@integrations/integrations.cursors.fake-spec';
import { defined } from '@integrations/integrations.definitions.fake-spec';
import { operationsContaining } from '@integrations/integrations.documents.fake-spec';
import {
  callingNoServer,
  discoveringNothing,
} from '@integrations/integrations.mcp.fake-spec';
import {
  callAuthFor,
  injecting,
} from '@integrations/integrations.secrets.fake-spec';
import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import {
  LINE_OF_WORDS,
  LONG_LINE,
} from '@platform/expressions/long-evaluation.fake-spec';
import type { SecretInjectionPort } from '@secrets/application/ports/secret-injection.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TelemetryPort } from '@shared-kernel/application/ports/telemetry.port';
import {
  entriesApart,
  FakeOutage,
} from '@shared-kernel/application/services/entries-apart.fake-spec';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { InputSchema } from '@shared-kernel/domain/value-objects/input-schema.vo';
import { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { Happened } from '@work/application/contracts/happenings.contract';
import type { HappeningReactionsPort } from '@work/application/ports/happening-reactions.port';
import { describe, expect, it, vi } from 'vitest';

const expressions = new CelExpressionEngine();

const runtimeWith = (
  outbound: Partial<HttpOutbound>,
  exchange: Partial<OAuth2Exchange> = {},
  clients: OAuth2ClientsPort = clientsFrom(),
) =>
  new CompiledIntegrationRuntime(
    new IntegrationReader(expressions, operationsContaining()),
    partial<HttpOutbound>(outbound),
    clients,
    partial<OAuth2Exchange>(exchange),
    discoveringNothing(),
    callingNoServer(),
    unlimited,
    unscoped,
    noNetwork,
    noFiles,
  );

const NOW = new Date('2026-09-07T10:00:00.000Z');
const TEAM = TeamId.of('team_1');

const poll = (headers = '') => `
integration: linear
poll:
  every: 60s
  request:
    method: GET
    url: https://api.linear.app/issues
${headers}  cursor: '\${{ body.lastId }}'
  events:
    - forEach: '\${{ body.issues }}'
      when: '\${{ item.done }}'
      raise:
        happening: linear.issue.completed
        label: Done
        summary: Done.
        marks:
          - kind: linear.issue
            value: '\${{ item.id }}'
`;

const READS_A_SECRET = `    auth:
      secrets: [secret.LINEAR_TOKEN]
`;

const config = (file: string, teamId = TEAM): TeamDefinedIntegrations => ({
  teamId,
  integrations: [defined(file)],
});

const REPLY: OutboundResult = {
  ok: true,
  status: 200,
  response: {
    issues: [
      { id: 'ENG-1', done: true },
      { id: 'ENG-2', done: false },
    ],
    lastId: 'ENG-2',
  },
  capture: {},
};

const polling = (
  cursors: FakePollCursors,
  run: (
    request: unknown,
    against: { cursor: string },
    credentials?: Credentials,
  ) => Promise<OutboundResult>,
  react: HappeningReactionsPort['react'],
  file = poll(),
  injection: SecretInjectionPort = injecting().injection,
  lookups: LookupCallsPort = noLookups,
  now: () => Date = () => NOW,
  teams: readonly TeamId[] = [TEAM],
  apart = entriesApart(now).apart,
  warn: LoggerPort['warn'] = vi.fn(),
) =>
  new ProcessDuePolls(
    partial<DefinedIntegrationsPort>({
      everywhere: async () => teams.map((each) => config(file, each)),
    }),
    runtimeWith({ run }),
    partial<TeamDirectoryPort>({
      find: async () =>
        partial<TeamProfile>({
          id: TEAM,
          workspaceId: WorkspaceId.of('ws_1'),
          name: 'Platform',
          members: [],
        }),
    }),
    callAuthFor(injection),
    cursors,
    new WorkDeliveryReactions({ react }),
    lookups,
    partial<ClockPort>({ now }),
    { warn, info: vi.fn(), error: vi.fn(), debug: vi.fn() },
    apart,
  );

const working = (
  state: PollState = { cursor: null, handled: [], polledAt: null },
) => {
  const run = vi.fn(
    async (_request: unknown, _against: { cursor: string }) => REPLY,
  );
  const react = vi.fn(
    async (
      _workspaceId: unknown,
      _teamId: unknown,
      _happenings: Happened[],
      _receivedAs: string | null,
    ) => ({ kind: 'reacted' }) as const,
  );
  const cursors = new FakePollCursors();

  if (state.polledAt || nonEmpty(state.cursor)) {
    cursors.setState(TEAM, 'linear', state);
  }

  return { polls: polling(cursors, run, react), run, react, cursors };
};

describe('ProcessDuePolls', () => {
  it('polls the service with the cursor it last stored', async () => {
    const { polls, run } = working({
      cursor: 'ENG-0',
      handled: [],
      polledAt: null,
    });

    await polls.processDue();

    const against = firstOf(run.mock.calls)?.[1];
    expect(against?.cursor).toBe('ENG-0');
  });

  it('raises one word per matching item in the response', async () => {
    const { polls, react } = working();

    await polls.processDue();

    const raised = firstOf(react.mock.calls)?.[2];
    expect(raised).toHaveLength(1);
    expect(
      firstOf(raised ?? [])?.correlationKeys.marks.map((each) => each.value),
    ).toEqual(['ENG-1']);
  });

  it('names what it received by the cursor it polled from, so a poll taken again acts once', async () => {
    const { polls, react } = working({
      cursor: 'ENG-0',
      handled: [],
      polledAt: null,
    });

    await polls.processDue();

    expect(react.mock.calls[0]?.[3]).toBe('poll:linear:team_1:ENG-0');
  });

  it('stores the cursor the response named, and marks it run', async () => {
    const { polls, cursors } = working();

    await polls.processDue();

    expect(cursors.stateOf(TEAM, 'linear')).toEqual({
      cursor: 'ENG-2',
      handled: [],
      polledAt: NOW,
    });
  });

  it('reads in the next polls what it had no time for, and moves its cursor after that', async () => {
    const cursors = new FakePollCursors();
    const issues = [
      ...Array.from({ length: 50 }, (_, at) => ({
        id: `ENG-${at}`,
        done: LONG_LINE,
      })),
      { id: 'ENG-LAST', done: 'done' },
    ];
    const raised: string[] = [];
    let at = NOW;
    const polls = polling(
      cursors,
      async () => ({ ...REPLY, response: { issues, lastId: 'ENG-LAST' } }),
      async (_workspace, _team, happenings) => {
        raised.push(
          ...happenings.flatMap((each) =>
            each.correlationKeys.marks.map((mark) => mark.value),
          ),
        );

        return { kind: 'reacted' };
      },
      poll().replace('item.done', `item.done.matches("${LINE_OF_WORDS}")`),
      undefined,
      undefined,
      () => at,
    );

    await polls.processDue();

    const first = cursors.stateOf(TEAM, 'linear');
    expect(first).toMatchObject({ cursor: null });
    // Those that were stopped on their own are not read again.
    expect(first?.handled.length).toBeGreaterThan(0);

    for (
      let nth = 1;
      nth < 60 && cursors.stateOf(TEAM, 'linear')?.cursor === null;
      nth += 1
    ) {
      at = new Date(NOW.getTime() + nth * 61_000);
      await polls.processDue();
    }

    expect(raised).toEqual(['ENG-LAST']);
    expect(cursors.stateOf(TEAM, 'linear')).toMatchObject({
      cursor: 'ENG-LAST',
      handled: [],
    });
  }, 60_000);

  it('knows an item by the same key as before', async () => {
    const { polls, react } = working({
      cursor: 'ENG-0',
      handled: [
        createHash('sha256')
          .update('["linear.issue.completed#0",{"done":true,"id":"ENG-1"},0]')
          .digest('hex')
          .slice(0, 32),
      ],
      polledAt: null,
    });

    await polls.processDue();

    expect(react.mock.calls[0]?.[2]).toEqual([]);
  });

  it('does not poll one that is not yet due', async () => {
    const { polls, run } = working({
      cursor: 'ENG-0',
      handled: [],
      polledAt: new Date(NOW.getTime() - 30_000),
    });

    await polls.processDue();

    expect(run).not.toHaveBeenCalled();
  });

  it('polls one due again after its interval', async () => {
    const { polls, run } = working({
      cursor: 'ENG-0',
      handled: [],
      polledAt: new Date(NOW.getTime() - 61_000),
    });

    await polls.processDue();

    expect(run).toHaveBeenCalledTimes(1);
  });

  it('keeps its cursor and does not react when the service answers with an error', async () => {
    const react = vi.fn(async () => ({ kind: 'reacted' }) as const);
    const cursors = new FakePollCursors();
    cursors.setState(TEAM, 'linear', {
      cursor: 'ENG-0',
      handled: [],
      polledAt: null,
    });

    await polling(
      cursors,
      async () => ({
        ok: false,
        status: 500,
        response: null,
        capture: {},
      }),
      react,
    ).processDue();

    expect(react).not.toHaveBeenCalled();
    expect(cursors.stateOf(TEAM, 'linear')).toEqual({
      cursor: 'ENG-0',
      handled: [],
      polledAt: NOW,
    });
  });

  it('keeps its cursor and does not react while nobody allowed the team account for its host', async () => {
    const react = vi.fn(async () => ({ kind: 'reacted' }) as const);
    const cursors = new FakePollCursors();
    cursors.setState(TEAM, 'linear', {
      cursor: 'ENG-0',
      handled: [],
      polledAt: null,
    });

    await polling(
      cursors,
      async () => {
        throw new TokenHostNotAgreedError('Linear', 'files.example.com', false);
      },
      react,
    ).processDue();

    expect(react).not.toHaveBeenCalled();
    expect(cursors.stateOf(TEAM, 'linear')).toEqual({
      cursor: 'ENG-0',
      handled: [],
      polledAt: NOW,
    });
  });

  it('lets the call inject the workspace’s secrets as Spotlight’s own', async () => {
    const { injection, forSpotlight } = injecting({
      LINEAR_TOKEN: { host: 'api.linear.app', value: 'lin-1' },
    });
    const run = vi.fn(
      async (
        _request: unknown,
        _against: unknown,
        _credentials?: Credentials,
      ) => REPLY,
    );

    await polling(
      new FakePollCursors(),
      run,
      vi.fn(async () => ({ kind: 'reacted' }) as const),
      poll(READS_A_SECRET),
      injection,
    ).processDue();

    const credentials = present(firstOf(run.mock.calls)?.[2]);
    await credentials.injectedFor('https://api.linear.app/issues', [
      SecretName.of('LINEAR_TOKEN'),
    ]);

    expect(forSpotlight).toHaveBeenCalledWith({
      workspaceId: 'ws_1',
      secrets: ['LINEAR_TOKEN'],
      url: 'https://api.linear.app/issues',
    });
  });

  it('polls a slot once when two workers claim it together', async () => {
    let reads = 0;
    let bothRead: () => void = () => {};
    const together = new Promise<void>((resolve) => {
      bothRead = resolve;
    });
    const cursors = new FakePollCursors(async () => {
      reads += 1;
      if (reads === 2) {
        bothRead();
      }
      await together;
    });
    const run = vi.fn(async () => REPLY);
    const react = vi.fn(async () => ({ kind: 'reacted' }) as const);

    await Promise.all([
      polling(cursors, run, react).processDue(),
      polling(cursors, run, react).processDue(),
    ]);

    expect(run).toHaveBeenCalledTimes(1);
    expect(react).toHaveBeenCalledTimes(1);
  });

  it('will not move the cursor back when a later poll got the turn', async () => {
    const cursors = new FakePollCursors();
    const later = new Date(NOW.getTime() + 90_000);
    const react = vi.fn(async () => ({ kind: 'reacted' }) as const);
    const run = vi.fn(async () => {
      cursors.setState(TEAM, 'linear', {
        cursor: 'ENG-9',
        handled: [],
        polledAt: later,
      });
      return REPLY;
    });

    await polling(cursors, run, react).processDue();

    expect(cursors.stateOf(TEAM, 'linear')).toEqual({
      cursor: 'ENG-9',
      handled: [],
      polledAt: later,
    });
  });
});

const countingLookups = (called: unknown[]): LookupCallsPort =>
  new LookupCalls(
    partial<DefinedIntegrationsPort>({ ofTeam: async () => [] }),
    partial<IntegrationRuntimePort>({
      lookupTool: async () =>
        partial<ResolvedTool>({
          provided: ProvidedTool.of({
            integration: IntegrationKey.of('tracker'),
            name: 'state',
            description: 'Reads the state of an issue',
            backing: ToolBacking.action('state'),
            readOnly: true,
            approval: null,
            inputs: [
              {
                name: 'issue',
                schema: InputSchema.ofType('string', null),
                description: null,
                required: true,
                defaulted: false,
                stdin: false,
              },
            ],
          }),
          integration: partial<Integration>({
            actsAs: ActsAs.team(),
            key: IntegrationKey.of('tracker'),
          }),
          defaultFor: () => undefined,
          attempt: async (inputs) => {
            called.push(inputs);
            return { kind: 'answered', output: { open: true }, usage: null };
          },
        }),
    }),
    partial<CallAuthResolver>({ of: async () => partial<CallAuth>({}) }),
    partial<LoggerPort>({ info: vi.fn(), warn: vi.fn() }),
    partial<TelemetryPort>({ count: vi.fn(), measure: vi.fn() }),
  );

const reacting = () =>
  vi.fn(
    async (
      _workspaceId: unknown,
      _teamId: unknown,
      _happenings: Happened[],
      _receivedAs: string | null,
    ) => ({ kind: 'reacted' }) as const,
  );

const markValues = (
  react: ReturnType<typeof reacting>,
  call: number,
): readonly string[] =>
  (react.mock.calls[call]?.[2] ?? []).flatMap((each) =>
    each.correlationKeys.marks.map((mark) => mark.value),
  );

describe('a polled event whose lookup calls a tool', () => {
  const ROUTED = poll().replace(
    // oxlint-disable-next-line no-template-curly-in-string -- the file's own expression syntax
    "      when: '${{ item.done }}'\n",
    `      when: '\${{ lookup.open }}'
      lookup:
        call: tracker.state
        with:
          issue: '\${{ item.id }}'
`,
  );

  it('raises the items whose tool output when lets through', async () => {
    const called: unknown[] = [];
    const react = vi.fn(
      async (
        _workspaceId: unknown,
        _teamId: unknown,
        _happenings: Happened[],
        _receivedAs: string | null,
      ) => ({ kind: 'reacted' }) as const,
    );
    const lookups: LookupCallsPort = {
      forRead: () => ({
        call: async (_tool, written) => {
          called.push(written);
          return {
            kind: 'answered',
            output: { open: called.length === 2 },
            usage: null,
          };
        },
        request: () => true,
        unwritten: () => undefined,
      }),
    };

    await polling(
      new FakePollCursors(),
      async () => REPLY,
      react,
      ROUTED,
      injecting().injection,
      lookups,
    ).processDue();

    expect(called).toEqual([{ issue: 'ENG-1' }, { issue: 'ENG-2' }]);
    expect(
      react.mock.calls[0]?.[2].map((each) =>
        each.correlationKeys.marks.map((mark) => mark.value),
      ),
    ).toEqual([['ENG-2']]);
  });

  it('reads the events past its limit of lookup calls on the next poll, and moves its cursor only then', async () => {
    const ISSUES = 25;
    const issues = Array.from({ length: ISSUES }, (_, at) => ({
      id: `ENG-${at + 1}`,
      done: true,
    }));
    const called: unknown[] = [];
    const lookups = countingLookups(called);
    const react = vi.fn(
      async (
        _workspaceId: unknown,
        _teamId: unknown,
        _happenings: Happened[],
        _receivedAs: string | null,
      ) => ({ kind: 'reacted' }) as const,
    );
    const cursors = new FakePollCursors();
    let now = NOW;
    const polls = polling(
      cursors,
      async () => ({
        ...REPLY,
        response: { issues, lastId: `ENG-${ISSUES}` },
      }),
      react,
      ROUTED,
      injecting().injection,
      lookups,
      () => now,
    );
    const raisedIn = (call: number) =>
      (react.mock.calls[call]?.[2] ?? []).map((each) =>
        each.correlationKeys.marks.map((mark) => mark.value).join(),
      );

    await polls.processDue();

    expect(raisedIn(0)).toEqual(
      issues.slice(0, LOOKUP_CALLS_PER_READ).map((each) => each.id),
    );
    expect(cursors.stateOf(TEAM, 'linear')).toMatchObject({ cursor: null });
    expect(cursors.stateOf(TEAM, 'linear')?.handled).toHaveLength(
      LOOKUP_CALLS_PER_READ,
    );

    now = new Date(NOW.getTime() + 61_000);
    await polls.processDue();

    expect(raisedIn(1)).toEqual(
      issues.slice(LOOKUP_CALLS_PER_READ).map((each) => each.id),
    );
    expect(react.mock.calls[1]?.[3]).toBe(react.mock.calls[0]?.[3]);
    expect(called).toHaveLength(ISSUES);
    expect(cursors.stateOf(TEAM, 'linear')).toEqual({
      cursor: `ENG-${ISSUES}`,
      handled: [],
      polledAt: now,
    });
  });

  const issuesOf = (count: number, item: (at: number) => object) =>
    Array.from({ length: count }, (_, at) => item(at));

  const pollingOver = (
    cursors: FakePollCursors,
    react: ReturnType<typeof reacting>,
    issues: () => readonly object[],
    called: unknown[],
    now: () => Date,
    file = ROUTED,
  ) =>
    polling(
      cursors,
      async () => ({
        ...REPLY,
        response: { issues: issues(), lastId: 'ENG-9' },
      }),
      react,
      file,
      injecting().injection,
      countingLookups(called),
      now,
    );

  it('reads every one of the same items past its limit of lookup calls once', async () => {
    const ISSUES = LOOKUP_CALLS_PER_READ + 5;
    const called: unknown[] = [];
    const react = reacting();
    const cursors = new FakePollCursors();
    let now = NOW;
    const polls = pollingOver(
      cursors,
      react,
      () => issuesOf(ISSUES, () => ({ id: 'ENG-1', done: true })),
      called,
      () => now,
    );

    await polls.processDue();
    now = new Date(NOW.getTime() + 61_000);
    await polls.processDue();

    expect(called).toHaveLength(ISSUES);
    expect(markValues(react, 0)).toHaveLength(LOOKUP_CALLS_PER_READ);
    expect(markValues(react, 1)).toHaveLength(5);
    expect(cursors.stateOf(TEAM, 'linear')).toMatchObject({
      cursor: 'ENG-9',
      handled: [],
    });
  });

  it('does not read again what it read when its events change between polls of a page', async () => {
    const ISSUES = LOOKUP_CALLS_PER_READ + 5;
    const called: unknown[] = [];
    const cursors = new FakePollCursors();
    const issues = () =>
      issuesOf(ISSUES, (at) => ({ id: `ENG-${at + 1}`, done: true }));
    const EDITED = ROUTED.replace(
      '    - forEach:',
      `    - when: '\${{ false }}'
      raise:
        happening: linear.issue.seen
        label: Seen
        summary: Seen.
        marks:
          - kind: linear.issue
            value: '\${{ body.lastId }}'
    - forEach:`,
    );

    await pollingOver(
      cursors,
      reacting(),
      issues,
      called,
      () => NOW,
    ).processDue();
    await pollingOver(
      cursors,
      reacting(),
      issues,
      called,
      () => new Date(NOW.getTime() + 61_000),
      EDITED,
    ).processDue();

    expect(cursors.stateOf(TEAM, 'linear')).toMatchObject({ cursor: 'ENG-9' });
    expect(called).toHaveLength(ISSUES);
  });

  it('keeps no more than one page of what it read when the items of the page change', async () => {
    const ISSUES = LOOKUP_CALLS_PER_READ + 5;
    const called: unknown[] = [];
    const cursors = new FakePollCursors();
    let updated = 1;
    let now = NOW;
    const polls = pollingOver(
      cursors,
      reacting(),
      () =>
        issuesOf(ISSUES, (at) => ({
          id: `ENG-${at + 1}`,
          done: true,
          updated,
        })),
      called,
      () => now,
    );

    await polls.processDue();
    const first = cursors.stateOf(TEAM, 'linear')?.handled ?? [];
    updated = 2;
    now = new Date(NOW.getTime() + 61_000);
    await polls.processDue();
    const second = cursors.stateOf(TEAM, 'linear')?.handled ?? [];

    expect(first).toHaveLength(LOOKUP_CALLS_PER_READ);
    expect(second).toHaveLength(LOOKUP_CALLS_PER_READ);
    expect(second.filter((each) => first.includes(each))).toEqual([]);
  });
});

describe('a polled event whose lookup sends a request', () => {
  const REQUESTED = poll().replace(
    // oxlint-disable-next-line no-template-curly-in-string -- the file's own expression syntax
    "      when: '${{ item.done }}'\n",
    `      when: '\${{ item.done }}'
      lookup:
        request:
          method: GET
          url: https://api.linear.app/issues/\${{ item.id }}
        capture:
          open: '\${{ response.open }}'
`,
  );
  const BOTH = `${REQUESTED}    - forEach: '\${{ body.issues }}'
      when: '\${{ lookup.open }}'
      lookup:
        call: tracker.state
        with:
          issue: '\${{ item.id }}'
      raise:
        happening: linear.issue.called
        label: Called
        summary: Called.
        marks:
          - kind: linear.issue
            value: '\${{ item.id }}'
`;
  const ISSUES = 15;
  const issues = Array.from({ length: ISSUES }, (_, at) => ({
    id: `ENG-${at + 1}`,
    done: true,
  }));

  it('counts its requests and the tool calls of other events in one limit, and reads the rest on the next poll', async () => {
    const requested: unknown[] = [];
    const called: unknown[] = [];
    const react = reacting();
    const cursors = new FakePollCursors();
    let now = NOW;
    const polls = polling(
      cursors,
      async (_request, against) => {
        if ('item' in against) {
          requested.push(against.item);
          return { ...REPLY, response: { open: true } };
        }

        return { ...REPLY, response: { issues, lastId: 'ENG-15' } };
      },
      react,
      BOTH,
      injecting().injection,
      countingLookups(called),
      () => now,
    );

    await polls.processDue();

    expect(requested).toHaveLength(ISSUES);
    expect(called).toHaveLength(LOOKUP_CALLS_PER_READ - ISSUES);
    expect(markValues(react, 0)).toHaveLength(LOOKUP_CALLS_PER_READ);
    expect(cursors.stateOf(TEAM, 'linear')).toMatchObject({ cursor: null });

    now = new Date(NOW.getTime() + 61_000);
    await polls.processDue();

    expect(requested).toHaveLength(ISSUES);
    expect(called).toHaveLength(ISSUES);
    expect(markValues(react, 1)).toHaveLength(
      2 * ISSUES - LOOKUP_CALLS_PER_READ,
    );
    expect(cursors.stateOf(TEAM, 'linear')).toMatchObject({
      cursor: 'ENG-15',
      handled: [],
    });
  });
});

describe('a polled event over the whole response', () => {
  it('reads it again when the response changed between polls of a page', async () => {
    const called: unknown[] = [];
    const react = reacting();
    const cursors = new FakePollCursors();
    let ready = false;
    let now = NOW;
    const READY = poll()
      .replace(
        // oxlint-disable-next-line no-template-curly-in-string -- the file's own expression syntax
        "      when: '${{ item.done }}'\n",
        `      when: '\${{ lookup.open }}'
      lookup:
        call: tracker.state
        with:
          issue: '\${{ item.id }}'
`,
      )
      .replace(
        '    - forEach:',
        `    - when: '\${{ body.ready }}'
      raise:
        happening: linear.board.ready
        label: Ready
        summary: Ready.
        marks:
          - kind: linear.board
            value: '\${{ body.board }}'
    - forEach:`,
      );
    const polls = polling(
      cursors,
      async () => ({
        ...REPLY,
        response: {
          issues: Array.from(
            { length: LOOKUP_CALLS_PER_READ + 5 },
            (_, at) => ({
              id: `ENG-${at + 1}`,
              done: true,
            }),
          ),
          lastId: 'ENG-25',
          board: 'BOARD-1',
          ready,
        },
      }),
      react,
      READY,
      injecting().injection,
      countingLookups(called),
      () => now,
    );

    await polls.processDue();

    expect(markValues(react, 0)).not.toContain('BOARD-1');

    ready = true;
    now = new Date(NOW.getTime() + 61_000);
    await polls.processDue();

    expect(markValues(react, 1)).toContain('BOARD-1');
    expect(called).toHaveLength(LOOKUP_CALLS_PER_READ + 5);
    expect(cursors.stateOf(TEAM, 'linear')).toMatchObject({ cursor: 'ENG-25' });
  });
});

describe('a polled event over items CEL writes', () => {
  it('reads items that hold integers CEL counted, and moves its cursor', async () => {
    const react = reacting();
    const cursors = new FakePollCursors();
    const COUNTED = poll().replace(
      // oxlint-disable-next-line no-template-curly-in-string -- the file's own expression syntax
      "    - forEach: '${{ body.issues }}'\n",
      `    - forEach: '\${{ body.issues.map(each, {"id": each.id, "done": each.done, "of": size(body.issues)}) }}'
`,
    );

    await polling(cursors, async () => REPLY, react, COUNTED).processDue();

    expect(markValues(react, 0)).toEqual(['ENG-1']);
    expect(cursors.stateOf(TEAM, 'linear')).toEqual({
      cursor: 'ENG-2',
      handled: [],
      polledAt: NOW,
    });
  });

  it('keeps its cursor where the expression of the cursor had no answer, and raises nothing twice', async () => {
    const cursors = new FakePollCursors();
    const raised: number[] = [];
    const keys: (string | null)[] = [];
    let at = NOW;
    cursors.setState(TEAM, 'linear', {
      cursor: 'ENG-0',
      handled: [],
      polledAt: null,
    });

    const polls = polling(
      cursors,
      async () => ({
        ...REPLY,
        response: {
          issues: [{ id: 'ENG-1', done: true }],
          lastId: LONG_LINE,
        },
      }),
      async (_workspace, _team, happenings, receivedAs) => {
        raised.push(happenings.length);
        keys.push(receivedAs);

        return { kind: 'reacted' };
      },
      poll().replace(
        'body.lastId',
        `body.lastId.matches("${LINE_OF_WORDS}") ? "one" : "other"`,
      ),
      undefined,
      undefined,
      () => at,
    );

    await polls.processDue();
    at = new Date(NOW.getTime() + 61_000);
    await polls.processDue();

    expect(cursors.stateOf(TEAM, 'linear')).toMatchObject({ cursor: 'ENG-0' });
    expect(raised).toEqual([1, 0]);
    expect(keys[0]).toBe('poll:linear:team_1:ENG-0');
  });
});

describe('what a poll logs of the events it did not read', () => {
  const REPEATED = Array.from({ length: 39 }, () => 'body.issues').join(' + ');
  const reading = (forEach: string, happening: string) => `
    - forEach: '\${{ ${forEach} }}'
      when: '\${{ item.done }}'
      raise:
        happening: linear.issue.${happening}
        label: Done
        summary: Done.
        marks:
          - kind: linear.issue
            value: '\${{ item.id }}'
`;
  const EVENTS = [reading('body.due', 'due')];
  const loggedFor = async (events: readonly string[], text: string) => {
    const warn = vi.fn<LoggerPort['warn']>();
    const cursors = new FakePollCursors();
    const react = reacting();
    await polling(
      cursors,
      async () => ({
        ...REPLY,
        response: {
          issues: Array.from({ length: 512 }, (_, at) => ({
            id: `ENG-${at}`,
            done: false,
            text,
          })),
          due: [{ id: 'DUE-1', done: true }],
          lastId: 'NEXT',
        },
      }),
      react,
      `${poll().split('  events:\n')[0]}  events:${events.join('')}`,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      warn,
    ).processDue();

    return {
      raised: markValues(react, 0),
      logged: warn.mock.calls.filter(([context]) => 'event' in Object(context)),
    };
  };

  it('names each event whose list had no answer, with its integration', async () => {
    const { raised, logged } = await loggedFor(
      [reading(REPEATED, 'first'), reading(REPEATED, 'second'), ...EVENTS],
      'word '.repeat(12_000),
    );

    expect(raised).toEqual(['DUE-1']);
    expect(logged).toEqual(
      ['first', 'second'].map((each, at) => [
        {
          team: 'team_1',
          integration: 'linear',
          event: `linear.issue.${each}#0`,
          location: `poll.events[${at}].forEach`,
          reason: 'answers with more than 70,000,000 characters',
        },
        'A poll gave up on an event, so what it would have raised is missing',
      ]),
    );
  });

  it('names nothing where all was read', async () => {
    const { raised, logged } = await loggedFor(EVENTS, '');

    expect(raised).toEqual(['DUE-1']);
    expect(logged).toEqual([]);
  });
});

describe('polls of several teams', () => {
  const OTHER = TeamId.of('team_2');

  const pollingBoth = (
    cursors: FakePollCursors,
    run: Parameters<typeof polling>[1],
    react: Parameters<typeof polling>[2],
    apart = entriesApart(() => NOW).apart,
  ) =>
    polling(
      cursors,
      run,
      react,
      poll(),
      injecting().injection,
      noLookups,
      () => NOW,
      [TEAM, OTHER],
      apart,
    );

  it('polls for the other teams when the cursor of one cannot be read', async () => {
    const { run, react, cursors } = working();
    const { apart, logged } = entriesApart(() => NOW);
    const read = cursors.of.bind(cursors);
    vi.spyOn(cursors, 'of').mockImplementation((teamId, integration) =>
      teamId.equals(TEAM)
        ? Promise.reject(new Error('unreadable'))
        : read(teamId, integration),
    );
    const polls = pollingBoth(cursors, run, react, apart);

    await polls.processDue();
    await polls.processDue();

    expect(react.mock.calls.map(([, teamId]) => teamId)).toEqual([OTHER]);
    expect(logged).toMatchObject([{ team: 'team_1', integration: 'linear' }]);
  });

  it('polls for the other teams while the service of one takes long to answer', async () => {
    const { react, cursors } = working();
    let answer = (): void => undefined;
    const slow = new Promise<void>((resolve) => {
      answer = resolve;
    });
    let calls = 0;
    const done = pollingBoth(
      cursors,
      async () => {
        calls += 1;
        if (calls === 1) {
          await slow;
        }
        return REPLY;
      },
      react,
    ).processDue();

    await vi.waitFor(() => {
      expect(react).toHaveBeenCalledTimes(1);
    });
    answer();
    await done;
    expect(react).toHaveBeenCalledTimes(2);
  });

  it('ends the pass, and blames no poll, when the database is gone as a cursor is stored', async () => {
    const { run, react, cursors } = working();
    const { apart, logged } = entriesApart(() => NOW);
    const save = cursors.save.bind(cursors);
    vi.spyOn(cursors, 'save').mockImplementation((cursor) =>
      cursor.cursor === null
        ? save(cursor)
        : Promise.reject(new FakeOutage('gone')),
    );

    await expect(
      pollingBoth(cursors, run, react, apart).processDue(),
    ).rejects.toBeInstanceOf(FakeOutage);
    expect(logged).toEqual([]);
  });
});
