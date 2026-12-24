// Where Spotlight writes the memories a person accepted: which folder, which file name, and in whose pull request.
//
//   for the station, whose set Spotlight may not write  // → in the folder of its line
//   two that begin with the same words                  // → uploads-retry.md and uploads-retry-2.md
import { MemorySet } from '@memory/domain/aggregates/memory-set.aggregate';
import { MemoryProposal } from '@memory/domain/entities/memory-proposal.entity';
import {
  draftedName,
  draftsOf,
  placementsOf,
} from '@memory/domain/services/memory-drafting';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryFile } from '@memory/domain/value-objects/memory-file.vo';
import { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import { MemoryProposalId } from '@memory/domain/value-objects/memory-proposal-id.vo';
import { MemoryProvenance } from '@memory/domain/value-objects/memory-provenance.vo';
import { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import { MemorySetSource } from '@memory/domain/value-objects/memory-set-source.vo';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, orders, saying, seen } from './histories';

const NOW = new Date(Date.UTC(2026, 11, 1, 9));
const WORKSPACE = WorkspaceId.of('ws_1');
const TEAM = TeamId.of('team_1');
const LINE = LineId.of('line_1');
const STATION = StationId.of('station_1');

// ---- 1. Where each is written ----

type Level = 'team' | 'line' | 'station';

// A team has the set, may not have Spotlight write to it, or has none.
type Has = 'writable' | 'read only' | 'none';

const HAS: readonly Has[] = ['writable', 'read only', 'none'];

const PLACES = {
  team: {
    keys: { line: null, station: null },
    repository: 'acme/handbook',
    path: 'memory',
    holds: 'uploads-retry',
  },
  line: {
    keys: { line: 'delivery', station: null },
    repository: 'acme/api',
    path: 'memory/delivery',
    holds: 'queues',
  },
  station: {
    keys: { line: 'delivery', station: 'build' },
    repository: 'acme/api',
    path: 'memory/delivery/build',
    holds: 'pipelines',
  },
} as const satisfies Record<Level, unknown>;

const LEVELS: readonly Level[] = ['team', 'line', 'station'];

// Each says "Uploads retry" first, and then something of its own.
const WANTED = [
  'for the team',
  'for the line',
  'for the line, another',
  'for the station',
  'for another line',
  'drafted before in the line as uploads-retry',
  'to forget queues of the line',
] as const;

type Wanted = (typeof WANTED)[number];

// The sets that could take it, the closest first.
const COULD_TAKE: Readonly<Partial<Record<Wanted, readonly Level[]>>> = {
  'for the team': ['team'],
  'for the line': ['line', 'team'],
  'for the line, another': ['line', 'team'],
  'for the station': ['station', 'line', 'team'],
  'for another line': ['team'],
};

interface History {
  readonly has: Readonly<Record<Level, Has>>;
  readonly wanted: readonly Wanted[];
  // Another task's open pull request adds uploads-retry-2 to the line.
  readonly elsewhere: boolean;
}

let revision = 0;

const setAt = (
  level: Level,
  has: Exclude<Has, 'none'>,
  id: string = level,
  teamId = TEAM,
): MemorySet => {
  const { keys, repository, path, holds } = PLACES[level];

  return MemorySet.create({
    id: MemorySetId.of(id),
    workspaceId: WORKSPACE,
    teamId,
    keys,
    source: MemorySetSource.of({ repository, path }),
    files: [
      {
        name: MemoryName.of(holds),
        file: MemoryFile.of({
          content: 'Something.\n',
          digest: 'a'.repeat(64),
          body: MemoryBody.of('Something.'),
          repository: null,
          paths: [],
        }),
      },
    ],
    writable: has === 'writable',
    lines: [
      { id: LINE, key: 'delivery', stations: [{ id: STATION, key: 'build' }] },
    ],
    revisions: () => {
      revision += 1;

      return MemoryRevisionId.of(`revision_${revision}`);
    },
    at: NOW,
    by: ChangeActor.spotlight(WORKSPACE),
  });
};

const SCOPES: Readonly<
  Record<Wanted, { readonly lineId?: LineId; readonly stationId?: StationId }>
> = {
  'for the team': {},
  'for the line': { lineId: LINE },
  'for the line, another': { lineId: LINE },
  'for the station': { lineId: LINE, stationId: STATION },
  'for another line': { lineId: LineId.of('line_2') },
  'drafted before in the line as uploads-retry': { lineId: LINE },
  'to forget queues of the line': { lineId: LINE },
};

const proposalOf = (wanted: Wanted): MemoryProposal => {
  const id = MemoryProposalId.of(wanted);
  const scope = MemoryScope.of({ teamId: TEAM, ...SCOPES[wanted] });
  const provenance = MemoryProvenance.of({
    taskId: TaskId.of('task_1'),
    runId: RunId.of('run_1'),
    steps: [1],
    notes: [],
  });
  const proposal = (
    wanted === 'to forget queues of the line'
      ? MemoryProposal.forgetting({
          id,
          forgotten: {
            key: MemoryKey.parse('delivery/queues'),
            body: MemoryBody.of('Something.'),
            scope,
          },
          reason: 'The queue is gone.',
          provenance,
          recordedAt: NOW,
        })
      : MemoryProposal.remembering({
          id,
          body: MemoryBody.of(`Uploads retry\n\n${'- '.repeat(8)}${wanted}`),
          scope,
          provenance,
          recordedAt: NOW,
        })
  ).accepted(UserId.of('user_1'), NOW);

  return wanted === 'drafted before in the line as uploads-retry'
    ? proposal.opened({
        setId: MemorySetId.of('line'),
        name: MemoryName.of('uploads-retry'),
        repository: Repository.of(PLACES.line.repository),
        pullRequest: PullRequestUrl.of('https://github.com/acme/api/pull/7'),
      })
    : proposal;
};

const fileIn = (level: Level, name: string): string =>
  `${PLACES[level].path}/${name}.md`;

oracleProperty({
  id: 'memory-drafts',
  law: {
    statement:
      "An accepted memory is written into the closest set that applies to it and that Spotlight may write: its station's, else its line's, else its team's. One written before keeps its file, and one to forget has its file deleted. No two memories of a set get one file name, nor the name of a file the set holds or another task is adding: a new one takes the next free number. One pull request for each repository holds them. One that no such set takes is written nowhere.",
    authority:
      "memory-drafting.ts, at placementsOf: 'A proposal written before keeps its name; a new one is named after its first words, unlike any file of its set, any name another task's open pull request adds there, and any name an earlier proposal here took. A proposal with no writable set is unwritable: it waits to be copied by hand.' At targetOf: 'the most specific writable one where its scope applies.' At draftsOf: 'Groups the writable placements into one pull request per repository.' Two memories in one file would lose one of them.",
    limits: 'Up to three memories of one task. Names are in the next law.',
  },
  owns: [
    'src/contexts/memory/domain/services/memory-drafting.ts#placementsOf',
    'src/contexts/memory/domain/services/memory-drafting.ts#draftsOf',
    'src/contexts/memory/domain/services/memory-drafting.ts#targetOf',
    'src/contexts/memory/domain/services/memory-drafting.ts#holderOf',
    'src/contexts/memory/domain/services/memory-drafting.ts#placedFor',
    'src/contexts/memory/domain/services/memory-drafting.ts#placedSetOf',
    'src/contexts/memory/domain/services/memory-drafting.ts#writableSource',
    'src/contexts/memory/domain/value-objects/memory-set-source.vo.ts#MemorySetSource.fileOf',
  ],
  histories: orders(WANTED)
    .filter((each) => each.length <= 3)
    .flatMap((wanted) =>
      HAS.flatMap((team) =>
        HAS.flatMap((line) =>
          HAS.flatMap((station) =>
            [false, true].map((elsewhere): History => ({
              has: { team, line, station },
              wanted,
              elsewhere,
            })),
          ),
        ),
      ),
    ),
  label: ({ has, wanted, elsewhere }) =>
    `${LEVELS.map((level) => `${level} ${has[level]}`).join(', ')}: ${wanted.join('; ') || 'nothing'}${elsewhere ? '; another task adds one' : ''}`,
  resolve: (history: History) => history,
  model: ({ has, wanted, elsewhere }) => {
    const before = wanted.includes(
      'drafted before in the line as uploads-retry',
    );
    const taken: Record<Level, string[]> = {
      team: [PLACES.team.holds],
      line: [
        PLACES.line.holds,
        ...(elsewhere ? ['uploads-retry-2'] : []),
        ...(before ? ['uploads-retry'] : []),
      ],
      station: [PLACES.station.holds],
    };
    const drafts = new Map<string, unknown[]>();
    const nowhere: Wanted[] = [];

    for (const each of wanted) {
      const could = COULD_TAKE[each] ?? ['line'];
      const level = could.find((one) => has[one] === 'writable');

      if (!level) {
        nowhere.push(each);
        continue;
      }

      const name =
        each === 'to forget queues of the line'
          ? 'queues'
          : each === 'drafted before in the line as uploads-retry'
            ? 'uploads-retry'
            : ['uploads-retry', 2, 3, 4, 5]
                .map((one) =>
                  one === 'uploads-retry' ? one : `uploads-retry-${one}`,
                )
                .filter((one) => !taken[level].includes(one))[0];
      const { repository } = PLACES[level];

      taken[level].push(name);
      drafts.set(repository, [
        ...(drafts.get(repository) ?? []),
        {
          memory: each,
          file: fileIn(level, name),
          deletes: each === 'to forget queues of the line',
        },
      ]);
    }

    return { drafts: Object.fromEntries(drafts), nowhere };
  },
  driver: noting(({ has, wanted, elsewhere }, observe) => {
    const sets = [
      // Another team's, and one that was deleted, which nothing may be written to.
      setAt('team', 'writable', 'of another team', TeamId.of('team_2')),
      setAt('station', 'writable', 'deleted').delete(
        NOW,
        ChangeActor.spotlight(WORKSPACE),
      ),
      ...LEVELS.flatMap((level) => {
        const each = has[level];

        return each === 'none' ? [] : [setAt(level, each)];
      }),
    ];
    const placements = placementsOf(
      wanted.map(proposalOf),
      sets,
      elsewhere
        ? [
            {
              setId: MemorySetId.of('line'),
              name: MemoryName.of('uploads-retry-2'),
            },
          ]
        : [],
    );
    const drafts = draftsOf(placements);

    observe(
      'pull requests',
      drafts.map((each) => each.repository.value),
    );
    observe('placed', {
      drafts: Object.fromEntries(
        drafts.map((each) => [
          each.repository.value,
          each.files.map(({ proposal, path, deletes }) => ({
            memory: proposal.id.value,
            file: path,
            deletes,
          })),
        ]),
      ),
      nowhere: placements.flatMap((each) =>
        each.kind === 'unwritable' ? [each.proposal.id.value] : [],
      ),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'pull requests',
      'one pull request for each repository',
      seen(observations, 'pull requests'),
      Object.keys(expected.drafts),
    ) ??
    differs(
      'placed',
      'each in the file it belongs in',
      seen(observations, 'placed'),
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
      name: 'a pull request nobody asked for',
      law: 'one pull request for each repository',
      history: { enumerated: 0 },
      corrupt: saying('pull requests', ['acme/api']),
    },
    {
      name: 'nothing is placed',
      law: 'each in the file it belongs in',
      history: { enumerated: 0 },
      corrupt: saying('placed', 'nothing'),
    },
  ],
});

// ---- 2. What a file is named ----

// What a memory says, and the name that its first words make.
const NAMED = {
  'Uploads retry.': 'uploads-retry',
  '  Uploads\n\nretry\tlater ': 'uploads-retry-later',
  'one two three four five six seven eight nine':
    'one-two-three-four-five-six-seven-eight',
  '2 queues, not 3': '2-queues-not-3',
  '__init__ files -- skip': 'init-files-skip',
  '../../main.tf': 'main-tf',
  'Über alles': 'ber-alles',
  '!!!': 'memory',
  日本: 'memory',
  [`${'x'.repeat(70)} y`]: 'x'.repeat(60),
  [`${'x'.repeat(59)} yy`]: 'x'.repeat(59),
} as const;

// Which of its names are taken, by their number.
const TAKEN = [[], [1], [1, 2], [2], [1, 3], [1, 2, 3]] as const;

oracleProperty({
  id: 'memory-names',
  law: {
    statement:
      'The file of a new memory is named after its first eight words, in lowercase letters, digits and single dashes, at most 60 characters, or "memory" when that leaves nothing. When the name is taken it gets the first free number from 2 on. It can never name a place outside the folder, or a file that is not markdown.',
    authority:
      "memory-drafting.ts: LONGEST_DRAFTED_NAME and FALLBACK_NAME, and memory-drafting.spec.ts: 'names a file after the first words of the memory, apart from every name already taken' and 'writes only markdown inside the folder of a writable set, never Terraform'.",
    limits: 'The number comes on top of the 60 characters.',
  },
  owns: [
    'src/contexts/memory/domain/services/memory-drafting.ts#draftedName',
    'src/contexts/memory/domain/value-objects/memory-set-source.vo.ts#MemorySetSource.fileOf',
  ],
  histories: Object.entries(NAMED).flatMap(([says, name]) =>
    TAKEN.map((taken) => ({ says, name, taken })),
  ),
  label: ({ says, taken }) =>
    `${JSON.stringify(says)}, ${taken.join() || 'none'} taken`,
  model: ({ name, taken }) => {
    const free = [1, 2, 3, 4].filter(
      (each) => !taken.some((one) => one === each),
    )[0];

    return `memory/${name}${free === 1 ? '' : `-${free}`}.md`;
  },
  driver: noting(({ says, name, taken }, observe) => {
    observe(
      'file',
      MemorySetSource.of({ repository: 'acme/api', path: 'memory' }).fileOf(
        draftedName(
          MemoryBody.of(says).value,
          new Set(taken.map((each) => (each === 1 ? name : `${name}-${each}`))),
        ).value,
      ),
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'file',
      'named after its first words',
      seen(observations, 'file'),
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
      name: 'it has another name',
      law: 'named after its first words',
      history: { enumerated: 0 },
      corrupt: saying('file', 'memory/main.tf'),
    },
  ],
});
