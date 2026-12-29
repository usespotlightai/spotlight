// The candidates an agent of a search proposes, each of which has its replay paid for, while its calls fail, repeat or cross and the search ends.
//
//   the answer to a call is lost               // → the same call again gets the same candidate and replay
//   a third candidate where two may be         // → refused, with no replay
//   the change can't be written in the file    // → the reason, with no replay, unless a person asked for the search
//   a person stops the search during a call    // → nothing is replayed for that call
//   the seed's prompt, é written as e and ´    // → refused, with no replay
import { ProposeSearchCandidateHandler } from '@replays/application/commands/handlers/propose-search-candidate.handler';
import { ProposeSearchCandidateCommand } from '@replays/application/commands/propose-search-candidate.command';
import type { LinesPort } from '@replays/application/ports/lines.port';
import {
  CLOCK,
  FakeSuppliers,
  IDS,
  InMemoryReplays,
  peopleWho,
  snapshotsFor,
} from '@replays/application/services/replays.fake-spec';
import type { SearchRunDispatching } from '@replays/application/services/search-run-dispatch.service';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import { SearchReplaysPlanned } from '@replays/domain/events/search-replays-planned.event';
import {
  aBudget,
  aSearch,
  BY,
  candidateOf,
  later,
  LIVE_FINGERPRINT,
  SEARCH_ID,
} from '@replays/domain/replays.fake-spec';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import { isBlock } from '@replays/domain/value-objects/block-shape';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { Hypothesis } from '@replays/domain/value-objects/hypothesis.vo';
import { SearchAsk } from '@replays/domain/value-objects/search-ask.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';
import { agentRuns, ended, SEED } from './searches-in-memory';
import { Servers } from './servers';

const PER_ITERATION = 2;

// Three tries for each candidate it may propose.
const TRIES = 6;

const RUNNER = 'runner_1';

const ASK = SearchAsk.of({
  id: CandidateId.of('ask_firmer'),
  name: CandidateName.searched('firmer'),
  hypothesis: Hypothesis.of('A firmer prompt keeps it on task.'),
  requestedBy: UserId.of('user_1'),
  from: 1,
});

const CALLS = {
  one: { name: 'one', prompt: 'Try one.' },
  two: { name: 'two', prompt: 'Try two.' },
  three: { name: 'three', prompt: 'Try three.' },
  'one with another prompt': { name: 'one', prompt: 'Try one again.' },
  // It has the name of the live config, which none may have.
  'a wrong one': { name: 'seed', prompt: 'Try it.' },
  'one that cannot be written': { name: 'four', prompt: 'Try four.' },
  // The seed's prompt, with its accents written the other way: it changes nothing.
  'the seed in the other form': { name: 'same', prompt: 'Pru\u0308fe es.' },
} as const satisfies Record<string, { name: string; prompt: string }>;

type Call = keyof typeof CALLS;

const SEED_PROMPT = 'Pr\u00fcfe es.';

const isWrong = (call: Call): boolean =>
  call === 'a wrong one' || call === 'the seed in the other form';

const POINTS = [
  'once its run is known',
  'once the search is read',
  'once its config is checked',
  'before the search is locked',
  'once it is taken',
] as const;

const KINDS = [
  'its server dies',
  'the same call comes too',
  'another call comes too',
  'a person stops the search',
  'its run ends',
  'the search is deleted',
] as const;

interface Incident {
  readonly kind: (typeof KINDS)[number];
  readonly point: (typeof POINTS)[number];
}

interface History {
  // Whether a person asked for the search. Otherwise Spotlight started it by itself.
  readonly isAsked: boolean;
  readonly calls: readonly Call[];
  // In the last of the calls, each after the one before it, then at its point; one whose point never comes does not happen.
  readonly incidents: readonly Incident[];
}

const callNames: readonly Call[] = [
  'one',
  'two',
  'three',
  'one with another prompt',
  'a wrong one',
  'one that cannot be written',
];

const INCIDENTS: readonly Incident[] = KINDS.flatMap((kind) =>
  POINTS.map((point) => ({ kind, point })),
);

const times = (count: number, call: Call): readonly Call[] =>
  Array.from({ length: count }, () => call);

const spotlights: readonly Omit<History, 'isAsked'>[] = [
  ...sequences(callNames, 4).map((calls) => ({ calls, incidents: [] })),
  ...sequences(['one', 'a wrong one', 'the seed in the other form'] as const, 3)
    .filter((calls) => calls.includes('the seed in the other form'))
    .map((calls) => ({ calls, incidents: [] })),
  ...[3, 4, 5, 6, 7].flatMap((count) =>
    [
      [...times(count, 'a wrong one'), 'one', 'two'] as const,
      ['one', ...times(count, 'a wrong one'), 'two', 'one'] as const,
      [...times(count, 'one that cannot be written'), 'two', 'one'] as const,
    ].map((calls) => ({ calls, incidents: [] })),
  ),
  ...[
    ['one'] as const,
    ['a wrong one'] as const,
    ['one', 'two'] as const,
    ['one', 'one'] as const,
    ['the seed in the other form'] as const,
  ].flatMap((calls) =>
    [
      ...INCIDENTS.map((each) => [each]),
      ...INCIDENTS.flatMap((first) =>
        INCIDENTS.map((second) => [first, second]),
      ),
    ].map((incidents) => ({ calls, incidents })),
  ),
];

const histories: readonly History[] = [
  ...spotlights.map((each) => ({ ...each, isAsked: false })),
  ...spotlights
    .filter(({ calls }) => calls.includes('one that cannot be written'))
    .map((each) => ({ ...each, isAsked: true })),
];

type Told = 'taken' | 'wrong' | 'refused';

// What each call is told while nothing comes between.
const toldInTurn = (
  calls: readonly Call[],
  isAsked: boolean,
): readonly Told[] => {
  const names = new Set<string>();
  let tries = 0;

  return calls.map((call) => {
    const { name } = CALLS[call];

    if (names.has(name)) {
      return 'taken';
    }
    if (names.size >= PER_ITERATION || tries >= TRIES) {
      return 'refused';
    }

    tries += 1;
    if (isWrong(call) || (call === 'one that cannot be written' && !isAsked)) {
      return 'wrong';
    }
    names.add(name);

    return 'taken';
  });
};

oracleProperty({
  id: 'search-candidates-proposed',
  law: {
    statement:
      'An agent of a search gets one replay for each candidate it names, and for no more of them than an iteration may have, also when its calls cross or come again after a server died. The same name again gets the same candidate and the same replay, whatever config comes with it. A proposal that is wrong, or that differs from the seed only in how its accents are written, gets none, nor does one that Spotlight could not write into the file of the station, unless a person asked for the search, and it uses one of the tries, three for each candidate that may be proposed. From when the search is stopped or deleted, or the run of the agent ended, no call gets a replay, not even one that had begun.',
    authority:
      "propose-search-candidate.handler.ts, at proposedBy and acceptProposal; search-iteration.vo.ts, at ATTEMPTS_PER_PROPOSAL; search-flow.spec.ts: 'replays a valid proposal on the searched runs only, within a search replay’s ceiling, once however often it is sent' and 'rejects a proposal past the iteration’s candidates, and one from a run that is no longer the active run of the search'.",
    limits:
      'The first iteration of one search, with room for all its candidates under its ceiling. What makes a config wrong is in the specs of searched proposals; here it is a name none may have. That the lock of a search holds until its transaction ends is assumed. A candidate that a dead server left without a replay, or that stays behind when a call is refused, costs nothing and is not looked for.',
  },
  owns: [
    'src/contexts/replays/application/commands/handlers/propose-search-candidate.handler.ts#ProposeSearchCandidateHandler.execute',
    'src/contexts/replays/domain/aggregates/search.aggregate.ts#Search.acceptProposal',
    'src/contexts/replays/domain/aggregates/search.aggregate.ts#Search.proposalRejected',
    'src/contexts/replays/domain/value-objects/search-iteration.vo.ts#SearchIteration.mayPropose',
  ],
  histories,
  label: ({ isAsked, calls, incidents }) =>
    [
      ...(isAsked ? ['a person asked'] : []),
      calls.join(', ') || 'no call',
      ...incidents.map(({ kind, point }) => `${kind} ${point}`),
    ].join('; '),
  model: ({ isAsked, calls, incidents }) => ({
    told: incidents.length === 0 ? toldInTurn(calls, isAsked) : null,
  }),
  driver: noting(async ({ isAsked, calls, incidents }: History, observe) => {
    const memory = new InMemoryReplays();
    const suppliers = new FakeSuppliers();
    const servers = new Servers();
    const left = [...incidents];
    const runIds = agentRuns();
    const answers: { name: string; said: string }[] = [];
    // The replays that were planned by the time nothing more may be.
    const end: { planned: number | null } = { planned: null };
    let isLast = false;
    const search = ended(
      aSearch({
        budget: aBudget({ perIteration: PER_ITERATION, ceiling: 1_000 }),
        ...(isAsked ? { asks: [ASK] } : {}),
      }),
      SEED,
      'finished',
      runIds,
    );
    const run = search.activeRun?.value ?? '';
    const planned = (): readonly string[] =>
      memory.events
        .filter((each) => each instanceof SearchReplaysPlanned)
        .flatMap((each) => each.replayIds.map(({ value }) => value));
    const at = async (point: Incident['point'], call: Call): Promise<void> => {
      if (isLast && left.length > 0 && left[0].point === point) {
        const [{ kind }] = left.splice(0, 1);

        await happens(kind, call);
      }
    };
    const ends = async (change: (search: Search) => Search): Promise<void> => {
      const found = memory.searches.get(SEARCH_ID.value);

      if (found && end.planned === null) {
        await memory.searchRepository.save(change(found));
        end.planned = planned().length;
      }
    };
    const proposes = async (call: Call): Promise<Told | 'lost'> => {
      const { name, prompt } = CALLS[call];
      let told: Told | 'lost' = 'lost';

      await servers.work(async () => {
        const answer = await new ProposeSearchCandidateHandler(
          peopleWho(true),
          partial<LinesPort>({
            station: (line, station) => suppliers.lines.station(line, station),
          }),
          partial<
            ConstructorParameters<typeof ProposeSearchCandidateHandler>[2]
          >({
            validate: async (line, station, config) => {
              const checked = await suppliers.configs.validate(
                line,
                station,
                config,
              );

              await at('once its config is checked', call);

              // A hash tells two forms of a text apart, as the real one does.
              return checked?.ok &&
                isBlock(config) &&
                config.prompt === SEED_PROMPT
                ? { ...checked, hashes: checked.liveHashes }
                : checked;
            },
          }),
          {
            of: async (_line, _station, candidate) =>
              candidate?.value.prompt ===
              CALLS['one that cannot be written'].prompt
                ? {
                    kind: 'unwritable',
                    repository: 'acme/platform',
                    path: 'main.tf',
                    reason: 'It holds a comment.',
                  }
                : { kind: 'matches' },
          },
          partial<SearchRunDispatching>({
            leasedSearchRun: async (its, runner) => {
              const isLeased = its.value === run && runner === RUNNER;

              await at('once its run is known', call);

              return isLeased ? { searchId: SEARCH_ID, iteration: 1 } : null;
            },
          }),
          partial<SearchRepository>({
            find: async (id) => {
              const found = await memory.searchRepository.find(id);

              await at('once the search is read', call);

              return found;
            },
            locked: async (id) => {
              await at('before the search is locked', call);

              return memory.searchRepository.locked(id);
            },
            save: (saved) => memory.searchRepository.save(saved),
          }),
          memory.candidateRepository,
          memory.replayRepository,
          snapshotsFor(memory, suppliers),
          IDS,
          CLOCK,
          {
            inTransaction: async (work) => {
              const done = await work();

              await at('once it is taken', call);

              return done;
            },
          },
        )
          .execute(
            new ProposeSearchCandidateCommand(
              run,
              RUNNER,
              name,
              'A firmer prompt keeps it on task.',
              { key: 'build', name: 'Build', kind: 'work', prompt },
            ),
          )
          .catch((error: unknown) => {
            // Only what a search refuses: anything else is a failure of this test.
            if (
              !/no longer the active run|has proposed its 2 candidates/.test(
                String(error),
              )
            ) {
              throw error;
            }

            return null;
          });

        told =
          answer === null
            ? 'refused'
            : answer.outcome === 'proposed'
              ? 'taken'
              : 'wrong';
        if (answer?.outcome === 'proposed') {
          answers.push({
            name,
            said: `${answer.name} ${answer.candidateId} ${answer.replayId}`,
          });
        }
      });

      return told;
    };
    const happens = async (
      kind: Incident['kind'],
      call: Call,
    ): Promise<void> => {
      switch (kind) {
        case 'its server dies':
          return servers.dies();
        case 'the same call comes too':
          await proposes(call);
          return undefined;
        case 'another call comes too':
          await proposes('three');
          return undefined;
        case 'a person stops the search':
          return ends((each) => each.stop(later(2), BY));
        case 'its run ends':
          return ends((each) =>
            each.activeRun
              ? each.recordRunEnd(
                  each.activeRun,
                  { failed: false, started: true },
                  later(2),
                  runIds,
                )
              : each,
          );
        case 'the search is deleted':
          memory.searches.delete(SEARCH_ID.value);
          end.planned ??= planned().length;
          return undefined;
      }
    };

    search.pullEvents();
    await memory.searchRepository.add(search);
    memory.candidates.set(
      search.seed.candidateId.value,
      candidateOf(
        'live',
        search.seed.candidateId.value,
        null,
        null,
        LIVE_FINGERPRINT,
        [],
        { prompt: SEED_PROMPT },
      ),
    );

    const told: (Told | 'lost')[] = [];

    for (const [turn, call] of calls.entries()) {
      isLast = turn === calls.length - 1;
      told.push(await proposes(call));
      // An agent that hears nothing asks again.
      if (told.includes('lost')) {
        await proposes(call);
      }
    }
    if (incidents.length > 0) {
      for (const call of [...calls, 'three'] as const) {
        await proposes(call);
      }
    }

    const byName = new Map<string, Set<string>>();

    for (const { name, said } of answers) {
      byName.set(name, (byName.get(name) ?? new Set()).add(said));
    }

    const replays = planned();
    const kept = memory.searches.get(SEARCH_ID.value);

    observe('told', told);
    observe(
      'one answer for a name',
      [...byName.values()].every((each) => each.size === 1),
    );
    observe('no more than may be', replays.length <= PER_ITERATION);
    observe('each once', new Set(replays).size === replays.length);
    observe(
      'none after its end',
      end.planned === null || replays.length === end.planned,
    );
    // A replay for each candidate that the agent was told of, and none that the search does not know.
    observe(
      'as told',
      answers.every(({ said }) => replays.some((id) => said.endsWith(id))) &&
        (kept === undefined ||
          kept.proposals.map((each) => each.replay.replayId.value).join() ===
            replays.join()),
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no failure', seen(observations, 'error'), null) ??
    (expected.told === null
      ? null
      : differs(
          'told',
          'each call is told what the limits say',
          seen(observations, 'told'),
          expected.told,
        )) ??
    differs(
      'no more than may be',
      'no more replays than an iteration may have',
      seen(observations, 'no more than may be'),
      true,
    ) ??
    differs(
      'each once',
      'a replay is planned once',
      seen(observations, 'each once'),
      true,
    ) ??
    differs(
      'one answer for a name',
      'a name has one candidate and one replay',
      seen(observations, 'one answer for a name'),
      true,
    ) ??
    differs(
      'none after its end',
      'nothing is replayed for a search that ended',
      seen(observations, 'none after its end'),
      true,
    ) ??
    differs(
      'as told',
      'the agent hears of every replay it gets',
      seen(observations, 'as told'),
      true,
    ) ??
    pass,
  calibrations: [
    {
      name: 'a third replay',
      law: 'no more replays than an iteration may have',
      history: { enumerated: 0 },
      corrupt: saying('no more than may be', false),
    },
    {
      name: 'a name with two candidates',
      law: 'a name has one candidate and one replay',
      history: { enumerated: 0 },
      corrupt: saying('one answer for a name', false),
    },
  ],
});
