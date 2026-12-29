// What Terraform keeps in Spotlight, as its http backend asks for it: locks, writes and unlocks, one after the other, two at
// once, and again after an answer that was lost.
//
//   ci locks as A; ci writes "next" as A; ci unlocks A             // → "next", free
//   ci unlocks A while its write as A is saved                     // → both are done, and it is free
//   ci unlocks A, the answer is lost; other locks as B; ci again   // → locked by B, which keeps it
import { createHash } from 'node:crypto';

import { LockTerraformStateHandler } from '@configuration/application/commands/handlers/lock-terraform-state.handler';
import { UnlockTerraformStateHandler } from '@configuration/application/commands/handlers/unlock-terraform-state.handler';
import { WriteTerraformStateHandler } from '@configuration/application/commands/handlers/write-terraform-state.handler';
import { LockTerraformStateCommand } from '@configuration/application/commands/lock-terraform-state.command';
import { UnlockTerraformStateCommand } from '@configuration/application/commands/unlock-terraform-state.command';
import { WriteTerraformStateCommand } from '@configuration/application/commands/write-terraform-state.command';
import type { StateChanged } from '@configuration/application/dto/terraform-state-outcomes.dto';
import { ReadTerraformStateHandler } from '@configuration/application/queries/handlers/read-terraform-state.handler';
import { ReadTerraformStateQuery } from '@configuration/application/queries/read-terraform-state.query';
import { TerraformStates } from '@configuration/application/services/terraform-states.service';
import { TerraformStateLockReleased } from '@configuration/domain/events/terraform-state-lock-released.event';
import { TerraformStateWritten } from '@configuration/domain/events/terraform-state-written.event';
import { StateName } from '@configuration/domain/value-objects/state-name.vo';
import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import { TranslatedDomainError } from '@shared-kernel/application/errors/translated-domain-error';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { Actor } from '@shared-kernel/domain/value-objects/actor.vo';
import { Client } from '@shared-kernel/domain/value-objects/client.vo';
import { PersonPrincipal } from '@shared-kernel/domain/value-objects/principal.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import {
  StateBodiesInMemory,
  TerraformStatesInMemory,
  type Trouble,
} from './terraform-states-in-memory';
import { walksFrom } from './walks';

const WORKSPACE = WorkspaceId.of('ws_1');
const NAME = StateName.of('default');
const AT = new Date('2026-12-01T10:00:00Z');

// ci and other may plan and configure, planner may only plan.
type Who = 'ci' | 'other' | 'planner';
type LockId = 'A' | 'B' | 'P';

const TEXTS = {
  older: { serial: 4, lineage: 'one', of: 'older' },
  first: { serial: 5, lineage: 'one', of: 'first' },
  'another first': { serial: 5, lineage: 'one', of: 'another first' },
  next: { serial: 6, lineage: 'one', of: 'next' },
  foreign: { serial: 7, lineage: 'two', of: 'foreign' },
} as const;

type Text = keyof typeof TEXTS;

type Request =
  | { readonly does: 'lock'; readonly by: Who; readonly id: LockId }
  | { readonly does: 'unlock'; readonly by: Who; readonly id: LockId }
  | { readonly does: 'force'; readonly by: Who }
  | {
      readonly does: 'write';
      readonly by: Who;
      readonly text: Text;
      readonly id: LockId | null;
    };

const REQUESTS = {
  'ci locks as A': { does: 'lock', by: 'ci', id: 'A' },
  'other locks as A': { does: 'lock', by: 'other', id: 'A' },
  'other locks as B': { does: 'lock', by: 'other', id: 'B' },
  'planner locks as P': { does: 'lock', by: 'planner', id: 'P' },
  'ci unlocks A': { does: 'unlock', by: 'ci', id: 'A' },
  'other unlocks A': { does: 'unlock', by: 'other', id: 'A' },
  'planner unlocks A': { does: 'unlock', by: 'planner', id: 'A' },
  'planner unlocks P': { does: 'unlock', by: 'planner', id: 'P' },
  'other forces it free': { does: 'force', by: 'other' },
  'planner forces it free': { does: 'force', by: 'planner' },
  'ci writes older': { does: 'write', by: 'ci', text: 'older', id: null },
  'ci writes first': { does: 'write', by: 'ci', text: 'first', id: null },
  'ci writes another first': {
    does: 'write',
    by: 'ci',
    text: 'another first',
    id: null,
  },
  'ci writes next as A': { does: 'write', by: 'ci', text: 'next', id: 'A' },
  'ci writes first as A': { does: 'write', by: 'ci', text: 'first', id: 'A' },
  'other writes next as B': {
    does: 'write',
    by: 'other',
    text: 'next',
    id: 'B',
  },
  'other writes foreign': {
    does: 'write',
    by: 'other',
    text: 'foreign',
    id: null,
  },
  'planner writes next as P': {
    does: 'write',
    by: 'planner',
    text: 'next',
    id: 'P',
  },
} as const satisfies Record<string, Request>;

type Asked = keyof typeof REQUESTS;

const ASKED = Object.keys(REQUESTS).filter(
  (each): each is Asked => each in REQUESTS,
);

const TROUBLES: readonly Trouble[] = [
  'its text is not stored',
  'it breaks off before its save',
  'it breaks off after its save',
];

interface History {
  readonly before: readonly Asked[];
  readonly asked: Asked;
  // Come when the request has read the state, and are through before the request goes on.
  readonly meanwhile?: readonly Asked[];
  // Then Terraform sends the same request again.
  readonly trouble?: Trouble;
}

// What is kept, and what an answer says.
interface Kept {
  readonly lock: { readonly id: LockId; readonly by: Who } | null;
  readonly texts: readonly Text[];
  // Who wrote each of them.
  readonly writers: readonly Who[];
  readonly told: readonly string[];
}

interface Answered {
  readonly answer: string;
  readonly kept: Kept;
}

const NOTHING: Kept = { lock: null, texts: [], writers: [], told: [] };

// The rule, from Terraform's page on its http backend and the messages that Spotlight answers with.
const refusedWrite = (
  { lock, texts }: Kept,
  text: Text,
  id: LockId | null,
): string | null => {
  if (lock && lock.id !== id) {
    return `locked by ${lock.id}`;
  }
  if (!lock && id !== null) {
    return 'its lock is lost';
  }

  if (texts.length === 0) {
    return null;
  }

  const latest = texts[texts.length - 1];

  if (TEXTS[latest].lineage !== TEXTS[text].lineage) {
    return 'another lineage';
  }
  if (TEXTS[text].serial < TEXTS[latest].serial) {
    return 'behind the serial';
  }

  return TEXTS[text].serial === TEXTS[latest].serial && text !== latest
    ? 'other content at the serial'
    : null;
};

const answered = (kept: Kept, asked: Asked): Answered => {
  const request: Request = REQUESTS[asked];
  const { by } = request;
  const { lock } = kept;
  const refused = (answer: string): Answered => ({ answer, kept });
  const done = (change: Partial<Kept>): Answered => ({
    answer: 'done',
    kept: { ...kept, ...change },
  });

  if (request.does === 'lock') {
    const { id } = request;

    return lock === null
      ? done({ lock: { id, by } })
      : refused(
          lock.id === id && lock.by === by ? 'done' : `locked by ${lock.id}`,
        );
  }

  if (by === 'planner' && request.does !== 'unlock') {
    return refused('needs configure');
  }

  if (request.does === 'write') {
    const { text, id } = request;
    const no = refusedWrite(kept, text, id);

    return no === null
      ? done({
          texts: [...kept.texts, text],
          writers: [...kept.writers, by],
          told: [
            ...kept.told,
            `${kept.texts.length === 0 ? 'created' : 'updated'} by ${by}: ${text}`,
          ],
        })
      : refused(no);
  }

  if (!lock) {
    return refused('done');
  }
  if (request.does === 'force') {
    return done({
      lock: null,
      told: [
        ...kept.told,
        `released by ${by}: ${lock.id} of ${lock.by}, forced`,
      ],
    });
  }
  if (lock.id !== request.id) {
    return refused(`locked by ${lock.id}`);
  }
  if (lock.by === by) {
    return done({ lock: null });
  }

  return by === 'planner'
    ? refused('needs configure')
    : done({
        lock: null,
        told: [
          ...kept.told,
          `released by ${by}: ${lock.id} of ${lock.by}, held-by-another`,
        ],
      });
};

const BROKE_OFF = 'broke off';
const CHANGED_MEANWHILE = 'changed meanwhile';

interface Expected {
  readonly answers: readonly string[];
  readonly kept: Kept;
}

const expectedOf = ({
  before,
  asked,
  meanwhile,
  trouble,
}: History): Expected => {
  const start = before.reduce(
    (kept, each) => answered(kept, each).kept,
    NOTHING,
  );
  const alone = answered(start, asked);
  const changes = alone.kept !== start;

  if (meanwhile) {
    // One that changes nothing is through with what it read. One that does is as though it came after the other.
    const others = meanwhile.reduce<Expected>(
      ({ answers, kept }, each) => {
        const other = answered(kept, each);

        return { answers: [...answers, other.answer], kept: other.kept };
      },
      { answers: [], kept: start },
    );
    const { lock } = others.kept;
    // Force ends the lock that it met, and no other.
    const isAnothers =
      REQUESTS[asked].does === 'force' &&
      lock !== null &&
      (lock.id !== start.lock?.id || lock.by !== start.lock.by);
    const last = !changes
      ? { answer: alone.answer, kept: others.kept }
      : isAnothers
        ? { answer: CHANGED_MEANWHILE, kept: others.kept }
        : answered(others.kept, asked);

    return { answers: [...others.answers, last.answer], kept: last.kept };
  }

  if (!trouble) {
    return { answers: [alone.answer], kept: alone.kept };
  }

  const comes =
    changes &&
    (trouble !== 'its text is not stored' || REQUESTS[asked].does === 'write');
  const saved =
    !comes || trouble === 'it breaks off after its save' ? alone.kept : start;
  const again = answered(saved, asked);

  return {
    answers: [comes ? BROKE_OFF : alone.answer, again.answer],
    kept: again.kept,
  };
};

const STARTS = walksFrom<Kept, Asked>({
  start: NOTHING,
  steps: ASKED,
  after: (kept, asked) => {
    const next = answered(kept, asked).kept;

    return next === kept ? null : next;
  },
  facts: ({ lock, texts }) => [lock, texts[texts.length - 1]],
  apart: ({ lock, texts }) => [lock, texts[texts.length - 1]],
}).map((each) => each.steps);

// A run ends, or is ended, and the next one takes the state.
const ENDS_THEN_LOCKS: readonly (readonly Asked[])[] = ASKED.filter((each) =>
  ['unlock', 'force'].includes(REQUESTS[each].does),
).flatMap((ends) =>
  ASKED.filter((each) => REQUESTS[each].does === 'lock').map((locks) => [
    ends,
    locks,
  ]),
);

const HISTORIES: readonly History[] = STARTS.flatMap((before) =>
  ASKED.flatMap((asked): History[] => [
    { before, asked },
    ...ASKED.map((each) => ({ before, asked, meanwhile: [each] })),
    ...ENDS_THEN_LOCKS.map((meanwhile) => ({ before, asked, meanwhile })),
    ...TROUBLES.map((trouble) => ({ before, asked, trouble })),
  ]),
);

const actorOf = (who: Who): Actor =>
  Actor.of(PersonPrincipal.of(UserId.of(who)), Client.named(undefined));

const bodyOf = (text: Text): Uint8Array =>
  new TextEncoder().encode(JSON.stringify({ version: 4, ...TEXTS[text] }));

const textIn = (body: Uint8Array): unknown => {
  const read: unknown = JSON.parse(new TextDecoder().decode(body));

  return typeof read === 'object' && read !== null && 'of' in read
    ? read.of
    : read;
};

const infoOf = (id: LockId) => ({ ID: id, Who: `${id}@runner` });

const REFUSALS: Readonly<Record<string, string>> = {
  TerraformStateLockLostError: 'its lock is lost',
  TerraformStateLineageMismatchError: 'another lineage',
  TerraformStateSerialBehindError: 'behind the serial',
  TerraformStateDivergedError: 'other content at the serial',
  TerraformStateVersionConflictError: CHANGED_MEANWHILE,
};

const spoken = async (
  answering: Promise<StateChanged>,
): Promise<string | undefined> => {
  try {
    const changed = await answering;

    switch (changed?.outcome) {
      case 'locked':
        return changed.holder.Who === `${String(changed.holder.ID)}@runner`
          ? `locked by ${String(changed.holder.ID)}`
          : 'locked, without its lock info';
      case 'forbidden':
        return `needs ${changed.act}`;
      case 'done':
      case undefined:
        return changed?.outcome;
    }
  } catch (error) {
    if (error instanceof TranslatedDomainError) {
      return REFUSALS[error.refusal.name] ?? error.refusal.name;
    }

    return error instanceof Error && error.message.startsWith('Connection')
      ? BROKE_OFF
      : String(error);
  }
};

const access = partial<WorkspaceAccessPort>({
  permissionsInSlug: async (slug, principal) => ({
    workspaceId: WORKSPACE,
    slug,
    plans: true,
    configures: principal.toString() !== 'person:planner',
    scopes: new Set(),
    isAdmin: false,
  }),
});

const backend = () => {
  const states = new TerraformStatesInMemory();
  const bodies = new StateBodiesInMemory(states);
  let made = 0;
  const ids = { generate: () => `id_${++made}` };
  const clock = { now: () => AT, sleep: async () => undefined };
  const named = new TerraformStates(states, ids);
  const locks = new LockTerraformStateHandler(access, named, states, clock);
  const unlocks = new UnlockTerraformStateHandler(access, states);
  const writes = new WriteTerraformStateHandler(
    access,
    named,
    states,
    bodies,
    ids,
    clock,
  );

  const ask = (asked: Asked): Promise<string | undefined> => {
    const request: Request = REQUESTS[asked];
    const actor = actorOf(request.by);

    switch (request.does) {
      case 'lock':
        return spoken(
          locks.execute(
            new LockTerraformStateCommand(
              'acme',
              NAME.value,
              actor,
              infoOf(request.id),
            ),
          ),
        );
      case 'write': {
        const body = bodyOf(request.text);

        return spoken(
          writes.execute(
            new WriteTerraformStateCommand(
              'acme',
              NAME.value,
              actor,
              request.id,
              body,
              createHash('md5').update(body).digest('hex'),
            ),
          ),
        );
      }
      case 'unlock':
      case 'force': {
        const forced = request.does === 'force';

        return spoken(
          unlocks.execute(
            new UnlockTerraformStateCommand(
              'acme',
              NAME.value,
              actor,
              forced,
              forced ? undefined : infoOf(request.id),
            ),
          ),
        );
      }
    }
  };

  const read = async (): Promise<unknown> => {
    const found = await new ReadTerraformStateHandler(
      access,
      states,
      bodies,
    ).execute(
      new ReadTerraformStateQuery(
        'acme',
        NAME.value,
        actorOf('planner').principal,
      ),
    );

    return found?.outcome === 'found' ? textIn(found.body) : found?.outcome;
  };

  return { states, bodies, ask, read };
};

const whoOf = (principal: string | undefined): string =>
  principal?.replace('person:', '') ?? 'nobody';

const toldOf = (event: unknown): string => {
  if (event instanceof TerraformStateWritten) {
    const { change, written } = event;
    const text = Object.values(TEXTS).find(
      ({ of }) =>
        createHash('md5').update(bodyOf(of)).digest('hex') ===
        written.snapshot.md5,
    );

    return `${change.action} by ${whoOf(change.by.actor?.principal.toString())}: ${text?.of ?? 'nothing known'}`;
  }

  if (event instanceof TerraformStateLockReleased) {
    const { by, recordedDetail } = event.change;

    return `released by ${whoOf(by.actor?.principal.toString())}: ${String(recordedDetail.lock)} of ${whoOf(String(recordedDetail.heldBy))}, ${String(recordedDetail.released)}`;
  }

  return String(event);
};

oracleProperty({
  id: 'terraform-state-requests',
  law: {
    statement:
      "A free state takes a lock, and the same lock again. While it is locked, any other lock, and any write or unlock that does not name the lock's ID, is answered with the info of the lock that is held. A write that names a lock no longer held is refused, and so is one of another lineage, with a lower serial, or with other content at the same serial. A lock ends for who took it, or for who may configure, by its ID or by force. To unlock what is free is done. Who may only plan takes and ends their own lock, and writes nothing. Of two requests at once, each is answered, and the state is kept, as though one came wholly after the other. Force ends only the lock that it met: when another run took the state meanwhile, that run keeps its lock, and the answer says that the state changed. A request that breaks off is kept whole or not at all, and Terraform may send it again. The state that is read is the last one written. Each version that is kept names who wrote it. Each write, and each release of a lock by another or by force, is told once with who made it. A version that is kept has its text, and a text that no version has is left only by a save that broke off.",
    authority:
      "Terraform's page on the http backend: 'The endpoint should return a 423: Locked or 409: Conflict with the holding lock info when it's already taken', 'The ID of the holding lock info will be added as a query parameter to state updates requests', and 'retry_max: The number of HTTP request retries. Defaults to 2'. terraform-state.aggregate.spec.ts: 'keeps a lock the same holder takes again', 'refuses the same lock ID from another principal', 'lets only the principal that took the lock release it, unless it may force', 'treats releasing a free lock as done', 'refuses a write that names a lock no one holds any more', 'refuses a write from another lineage', 'refuses a write behind the latest serial, and takes the same serial again', 'refuses other content at the same serial, as another run wrote it', and 'records a forced unlock and a release of another principal’s lock, but not the holder’s own release'. write-terraform-state.handler.spec.ts: 'keeps the body when the save breaks off, as the version may be saved'. That two requests at once end as one after the other, and that force ends only the lock that it met, are rules of this oracle.",
    limits:
      'One state of one workspace. A write that could be refused for its lock and for what it holds is refused for its lock. The second request comes when the first has read the state, and is through before the first goes on. A third comes only as a lock after an unlock, and nothing comes between later reads. No trouble comes with them. The 100 versions that are kept, the deletion with the workspace, the MD5 that Terraform sends, and the status codes are in plain and database tests. A lock that arrives again after its run ended is taken: nothing tells it from a new one.',
  },
  owns: [
    'src/contexts/configuration/domain/aggregates/terraform-state.aggregate.ts#TerraformState.lockAs',
    'src/contexts/configuration/domain/aggregates/terraform-state.aggregate.ts#TerraformState.unlock',
    'src/contexts/configuration/domain/aggregates/terraform-state.aggregate.ts#TerraformState.forceUnlock',
    'src/contexts/configuration/domain/aggregates/terraform-state.aggregate.ts#TerraformState.write',
    'src/contexts/configuration/domain/aggregates/terraform-state.aggregate.ts#TerraformState.assertFollows',
    'src/contexts/configuration/domain/aggregates/terraform-state.aggregate.ts#TerraformState.released',
    'src/contexts/configuration/application/commands/handlers/lock-terraform-state.handler.ts#LockTerraformStateHandler.execute',
    'src/contexts/configuration/application/commands/handlers/unlock-terraform-state.handler.ts#UnlockTerraformStateHandler.execute',
    'src/contexts/configuration/application/commands/handlers/write-terraform-state.handler.ts#WriteTerraformStateHandler.execute',
  ],
  histories: HISTORIES,
  label: ({ before, asked, meanwhile, trouble }) =>
    [
      ...before,
      `${asked}${meanwhile ? `, while ${meanwhile.join(' and ')}` : ''}${trouble ? `, but ${trouble}; again` : ''}`,
    ].join('; '),
  resolve: (history: History) => history,
  model: expectedOf,
  driver: noting(async ({ before, asked, meanwhile, trouble }, observe) => {
    const { states, bodies, ask, read } = backend();
    const answers: (string | undefined)[] = [];

    for (const each of before) {
      await ask(each);
    }

    if (meanwhile) {
      states.meanwhile = async () => {
        for (const each of meanwhile) {
          answers.push(await ask(each));
        }
      };
    }

    states.trouble = trouble ?? null;

    const last = await ask(asked);

    // A request that Spotlight refuses before it reads the state leaves the other to come after it.
    const waiting = states.meanwhile;

    states.meanwhile = null;
    states.trouble = null;
    await waiting?.();
    answers.push(last);

    if (trouble) {
      answers.push(await ask(asked));
    }

    const state = states.stored(WORKSPACE, NAME);
    const versions = state?.versions ?? [];
    const places = versions.map((each) =>
      [WORKSPACE.value, state?.id.value, each.id.value].join('/'),
    );

    observe('answers', answers);
    observe('lock', {
      lock: state?.lock
        ? {
            id: state.lock.id.value,
            by: whoOf(state.lock.lockedBy.value),
          }
        : null,
    });
    observe('read', await read());
    observe('numbers', [
      ...versions.map((each) => each.number),
      ...versions.map((each) => each.snapshot.serial),
    ]);
    observe(
      'writers',
      versions.map((each) => whoOf(each.writtenBy.value)),
    );
    observe('told', states.told.map(toldOf));
    observe('texts', {
      missing: places.filter((each) => !bodies.places.includes(each)).length,
      left: bodies.places.filter((each) => !places.includes(each)).length,
    });
  }),
  check: ({ asked, trouble }, observations, { answers, kept }): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'answers',
      'answers each request as though one came after the other',
      seen(observations, 'answers'),
      answers,
    ) ??
    differs('lock', 'keeps the lock', seen(observations, 'lock'), {
      lock: kept.lock,
    }) ??
    differs(
      'read',
      'reads the last state written',
      seen(observations, 'read'),
      kept.texts[kept.texts.length - 1] ?? 'empty',
    ) ??
    differs(
      'numbers',
      'keeps each write as the next version',
      seen(observations, 'numbers'),
      [
        ...kept.texts.map((_, at) => at + 1),
        ...kept.texts.map((each) => TEXTS[each].serial),
      ],
    ) ??
    differs(
      'writers',
      'keeps with each version who wrote it',
      seen(observations, 'writers'),
      kept.writers,
    ) ??
    differs(
      'told',
      'tells each write and each release by another once',
      seen(observations, 'told'),
      kept.told,
    ) ??
    differs(
      'texts',
      'keeps the text of each version, and no other but of a save that broke off',
      seen(observations, 'texts'),
      {
        missing: 0,
        left:
          trouble === 'it breaks off before its save' &&
          answers[0] === BROKE_OFF &&
          REQUESTS[asked].does === 'write'
            ? 1
            : 0,
      },
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 1 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'it answers nothing',
      law: 'answers each request as though one came after the other',
      history: { enumerated: 1 },
      corrupt: saying('answers', []),
    },
    {
      name: 'a version has no text',
      law: 'keeps the text of each version, and no other but of a save that broke off',
      history: { enumerated: 1 },
      corrupt: saying('texts', { missing: 1, left: 0 }),
    },
    {
      name: 'a version names somebody who did not write it',
      law: 'keeps with each version who wrote it',
      history: { enumerated: 0 },
      corrupt: saying('writers', ['nobody']),
    },
  ],
});
