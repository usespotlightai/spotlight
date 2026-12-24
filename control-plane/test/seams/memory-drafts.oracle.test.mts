// Where Spotlight writes the memories a person accepted: which folder, which file name, and in whose pull request.
//
//   for the station, whose set Spotlight may not write  // → in the folder of its line
//   two that begin with the same words                  // → uploads-retry.md and uploads-retry-2.md
import { MemoryProposalSet } from '@memory/domain/aggregates/memory-proposal-set.aggregate';
import { MemorySet } from '@memory/domain/aggregates/memory-set.aggregate';
import { MemoryProposal } from '@memory/domain/entities/memory-proposal.entity';
import {
  draftedName,
  draftsOf,
  holderOf,
  placementsOf,
  type SharedFolders,
} from '@memory/domain/services/memory-drafting';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryFile } from '@memory/domain/value-objects/memory-file.vo';
import { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import { MemoryProposalId } from '@memory/domain/value-objects/memory-proposal-id.vo';
import { MemoryProposalSetId } from '@memory/domain/value-objects/memory-proposal-set-id.vo';
import { MemoryProvenance } from '@memory/domain/value-objects/memory-provenance.vo';
import { MemoryPullRequests } from '@memory/domain/value-objects/memory-pull-request.vo';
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

import { noting, saying, seen, sequences } from './histories';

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
  'for another station of the line',
  'drafted before in the line as uploads-retry',
  'drafted before in the line, which sent another folder',
  'drafted before in the line, its folder not noted',
  'to forget queues of the line',
  'to forget uploads-retry of the line, which the line does not have',
] as const;

type Wanted = (typeof WANTED)[number];

// The sets that could take it, the closest first.
const COULD_TAKE: Readonly<Partial<Record<Wanted, readonly Level[]>>> = {
  'for the team': ['team'],
  'for the line': ['line', 'team'],
  'for the line, another': ['line', 'team'],
  'for the station': ['station', 'line', 'team'],
  'for another line': ['team'],
  'for another station of the line': ['line', 'team'],
  'to forget uploads-retry of the line, which the line does not have': [],
};

// What else is in the folder of the line, or on its way there, besides what this task drafts.
const ELSEWHERE = {
  nothing: null,
  "another task's open pull request adds uploads-retry-2": 'uploads-retry-2',
  "another task's merged one, not applied yet": 'uploads-retry',
  'a merged one of this task, not applied yet': 'uploads-retry',
  'a merged one, applied and removed since': null,
  "another task's open one, for a set since replaced": 'uploads-retry',
  "another task's merged one, for a set since replaced": 'uploads-retry',
  "another team's set of the folder holds uploads-retry": 'uploads-retry',
  "another task's open one, in the folder the line sent before": null,
  "another task's merged one, in the folder the line sent before": null,
  "another task's merged one, its folder not noted": 'uploads-retry',
  "another task's merged one, its folder not noted, in another repository":
    null,
} as const;

type Elsewhere = keyof typeof ELSEWHERE;

const ALL_ELSEWHERE: readonly Elsewhere[] = [
  'nothing',
  "another task's open pull request adds uploads-retry-2",
  "another task's merged one, not applied yet",
  'a merged one of this task, not applied yet',
  'a merged one, applied and removed since',
  "another task's open one, for a set since replaced",
  "another task's merged one, for a set since replaced",
  "another team's set of the folder holds uploads-retry",
  "another task's open one, in the folder the line sent before",
  "another task's merged one, in the folder the line sent before",
  "another task's merged one, its folder not noted",
  "another task's merged one, its folder not noted, in another repository",
];

// The folder the line sent before its set moved to the one it sends now.
const FOLDER_BEFORE = 'memory/before';

interface History {
  readonly has: Readonly<Record<Level, Has>>;
  readonly wanted: readonly Wanted[];
  readonly elsewhere: Elsewhere;
  // The set of the station sends the folder of the line, not one of its own.
  readonly shared: boolean;
}

const folderOf = (level: Level, shared: boolean): string =>
  PLACES[level === 'station' && shared ? 'line' : level].path;

// Those that have a file named uploads-retry in the folder the line sends now.
const NAMED_BEFORE: readonly Wanted[] = [
  'drafted before in the line as uploads-retry',
  'drafted before in the line, its folder not noted',
];

// These meet at most one other memory, with nothing else in the folder or on its way, and only where the folder is
// not shared.
const PLAIN_ONLY: readonly Wanted[] = [
  'for another station of the line',
  'to forget uploads-retry of the line, which the line does not have',
];

// One of them could not have got that name while something else had it, the other one included.
const canBe = ({ has, wanted, elsewhere, shared }: History): boolean =>
  wanted.filter((each) => NAMED_BEFORE.includes(each)).length <=
    (ELSEWHERE[elsewhere] === 'uploads-retry' ? 0 : 1) &&
  (!shared || (has.line !== 'none' && has.station !== 'none')) &&
  (!wanted.some((each) => PLAIN_ONLY.includes(each)) ||
    (wanted.length <= 2 && elsewhere === 'nothing' && !shared)) &&
  // Three memories meet the plain cases, two meet them all.
  (wanted.length <= 2 ||
    elsewhere === 'nothing' ||
    (!shared &&
      elsewhere === "another task's open pull request adds uploads-retry-2"));

let revision = 0;

const setAt = (
  level: Level,
  has: Exclude<Has, 'none'>,
  id: string = level,
  teamId = TEAM,
  {
    path,
    holds,
  }: { readonly path: string | null; readonly holds: string } = PLACES[level],
): MemorySet => {
  const { keys, repository } = PLACES[level];

  return MemorySet.create({
    id: MemorySetId.of(id),
    workspaceId: WORKSPACE,
    teamId,
    keys,
    source: path === null ? null : MemorySetSource.of({ repository, path }),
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
  'for another station of the line': {
    lineId: LINE,
    stationId: StationId.of('station_2'),
  },
  'drafted before in the line as uploads-retry': { lineId: LINE },
  'drafted before in the line, which sent another folder': { lineId: LINE },
  'drafted before in the line, its folder not noted': { lineId: LINE },
  'to forget queues of the line': { lineId: LINE },
  'to forget uploads-retry of the line, which the line does not have': {
    lineId: LINE,
  },
};

// The key of each that is to be forgotten.
const FORGETS: Readonly<Partial<Record<Wanted, string>>> = {
  'to forget queues of the line': 'delivery/queues',
  'to forget uploads-retry of the line, which the line does not have':
    'delivery/uploads-retry',
};

// The folder of each that was drafted before, or null where it was not noted.
const DRAFTED_INTO: Readonly<Partial<Record<Wanted, string | null>>> = {
  'drafted before in the line as uploads-retry': PLACES.line.path,
  'drafted before in the line, which sent another folder': FOLDER_BEFORE,
  'drafted before in the line, its folder not noted': null,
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
  const forgets = FORGETS[wanted];
  const proposal = (
    forgets !== undefined
      ? MemoryProposal.forgetting({
          id,
          forgotten: {
            key: MemoryKey.parse(forgets),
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

  const folder = DRAFTED_INTO[wanted];

  return folder !== undefined
    ? proposal.opened({
        setId: MemorySetId.of('line'),
        name: MemoryName.of('uploads-retry'),
        folder,
        repository: Repository.of(PLACES.line.repository),
        pullRequest: PullRequestUrl.of('https://github.com/acme/api/pull/7'),
      })
    : proposal;
};

// One that was written into the folder of the line, in the pull request of this or another task.
const writtenElsewhere = (
  task: string,
  name: string,
  setId: string,
  folder: string | null = PLACES.line.path,
  repository: string = PLACES.line.repository,
): MemoryProposal =>
  MemoryProposal.remembering({
    id: MemoryProposalId.of('elsewhere'),
    body: MemoryBody.of('Uploads retry, as was said before.'),
    scope: MemoryScope.of({ teamId: TEAM, lineId: LINE }),
    provenance: MemoryProvenance.of({
      taskId: TaskId.of(task),
      runId: RunId.of(`run of ${task}`),
      steps: [1],
      notes: [],
    }),
    recordedAt: NOW,
  })
    .accepted(UserId.of('user_1'), NOW)
    .opened({
      setId: MemorySetId.of(setId),
      name: MemoryName.of(name),
      folder,
      repository: Repository.of(repository),
      pullRequest: PullRequestUrl.of(`https://github.com/${repository}/pull/6`),
    });

const sharedWith = (elsewhere: Elsewhere): SharedFolders => {
  const written = (each: MemoryProposal): SharedFolders => ({
    sets: [],
    written: [each],
  });

  switch (elsewhere) {
    case 'nothing':
      return { sets: [], written: [] };
    case "another task's open pull request adds uploads-retry-2":
      return written(writtenElsewhere('task_2', 'uploads-retry-2', 'line'));
    case "another task's merged one, not applied yet":
      return written(
        writtenElsewhere('task_2', 'uploads-retry', 'line').merged(NOW),
      );
    case 'a merged one of this task, not applied yet':
      return written(
        writtenElsewhere('task_1', 'uploads-retry', 'line').merged(NOW),
      );
    case 'a merged one, applied and removed since':
      return written(
        writtenElsewhere('task_2', 'uploads-retry', 'line')
          .merged(NOW)
          .applied(NOW),
      );
    case "another task's open one, for a set since replaced":
      return written(
        writtenElsewhere('task_2', 'uploads-retry', 'line before'),
      );
    case "another task's merged one, for a set since replaced":
      return written(
        writtenElsewhere('task_2', 'uploads-retry', 'line before').merged(NOW),
      );
    case "another team's set of the folder holds uploads-retry":
      return {
        sets: [
          setAt('line', 'read only', 'line of team 2', TeamId.of('team_2'), {
            path: PLACES.line.path,
            holds: 'uploads-retry',
          }),
        ],
        written: [],
      };
    case "another task's open one, in the folder the line sent before":
      return written(
        writtenElsewhere('task_2', 'uploads-retry', 'line', FOLDER_BEFORE),
      );
    case "another task's merged one, in the folder the line sent before":
      return written(
        writtenElsewhere(
          'task_2',
          'uploads-retry',
          'line',
          FOLDER_BEFORE,
        ).merged(NOW),
      );
    case "another task's merged one, its folder not noted":
      return written(
        writtenElsewhere('task_2', 'uploads-retry', 'line', null).merged(NOW),
      );
    case "another task's merged one, its folder not noted, in another repository":
      return written(
        writtenElsewhere(
          'task_2',
          'uploads-retry',
          'line',
          null,
          'acme/before',
        ).merged(NOW),
      );
  }
};

oracleProperty({
  id: 'memory-drafts',
  law: {
    statement:
      "An accepted memory is written into the closest set that applies to it and that Spotlight may write: its station's, else its line's, else its team's. One written before keeps its file while its set sends that folder. Once the set moved to another folder, it is named there as a new one is. One whose folder was not noted keeps its name in the folder its set sends now. One to forget has its file deleted, in the set of its own team and place that holds it. When none holds it any more there is nothing to delete. Each file of a draft says its set, its name and its folder. A folder has one file for each name, whichever sets send it. So a new memory gets no name that a set of that folder holds, nor one that a pull request of any task adds there: while it is open, and once it merged until an apply brought it in. It takes the next free number. A name that was applied and then removed is free again, and one of the folder a set sent before takes nothing in the folder it sends now. One whose folder was not noted counts for its own set, in its own repository. One pull request for each repository holds the files. A memory that no such set takes is written nowhere.",
    authority:
      "memory-drafting.ts, at placementsOf: 'A proposal written before keeps its name while its memory set sends the folder it was written into. A new one, or one whose set moved to another folder, is named after its first words, unlike any other file of its folder, whichever memory set sends it: one a set holds, one a proposal of any task keeps until it is applied, and one an earlier proposal here took. A proposal with no writable set is unwritable: it waits to be copied by hand.' At targetOf: 'The memory set a new memory is written to: the most specific writable one where its scope applies.' At draftsOf: 'Groups the writable placements into one pull request per repository.' At holderOf: 'The memory set that holds the memory a proposal forgets, and its name there.' WrittenMemory in memory-proposal.entity.ts: 'Where a proposal was written: a file of the folder a memory set sent, in the pull request of its repository.' Two memories in one file would lose one of them.",
    limits:
      'Up to two memories of one task meet every case. Three meet those with nothing else in the folder or on its way, shared or not, and those where another open pull request adds uploads-retry-2 and the folder is not shared. One for another station, and one to forget that is gone, meet at most one other memory, with nothing else in the folder or on its way, and only where the folder is not shared. Only the set of the line moves, and once. An open pull request is not redrafted by the move itself, only at the next drafting of its task, so it can still merge into a folder that no set sends. One this task drafted before with its folder not noted is always in the repository its set sends. What a deleted task had merged is not covered: today its names are free at once, before the apply. Which apply lets go of a name is in the next law, and names are in the last.',
  },
  owns: [
    'src/contexts/memory/domain/services/memory-drafting.ts#placementsOf',
    'src/contexts/memory/domain/services/memory-drafting.ts#takenIn',
    'src/contexts/memory/domain/entities/memory-proposal.entity.ts#MemoryProposal.reservesName',
    'src/contexts/memory/domain/entities/memory-proposal.entity.ts#MemoryProposal.awaitsApply',
    'src/contexts/memory/domain/entities/memory-proposal.entity.ts#MemoryProposal.writtenIn',
    'src/contexts/memory/domain/services/memory-drafting.ts#draftsOf',
    'src/contexts/memory/domain/services/memory-drafting.ts#targetOf',
    'src/contexts/memory/domain/services/memory-drafting.ts#holderOf',
    'src/contexts/memory/domain/services/memory-drafting.ts#placedFor',
    'src/contexts/memory/domain/services/memory-drafting.ts#placedSetOf',
    'src/contexts/memory/domain/services/memory-drafting.ts#writableSource',
    'src/contexts/memory/domain/value-objects/memory-set-source.vo.ts#MemorySetSource.fileOf',
  ],
  histories: sequences(WANTED, 3)
    .filter((each) => new Set(each).size === each.length)
    .flatMap((wanted) =>
      HAS.flatMap((team) =>
        HAS.flatMap((line) =>
          HAS.flatMap((station) =>
            [false, true].flatMap((shared) =>
              ALL_ELSEWHERE.map((elsewhere): History => ({
                has: { team, line, station },
                wanted,
                elsewhere,
                shared,
              })),
            ),
          ),
        ),
      ),
    )
    .filter(canBe),
  label: ({ has, wanted, elsewhere, shared }) =>
    `${LEVELS.map((level) => `${level} ${has[level]}`).join(', ')}: ${wanted.join('; ') || 'nothing'}; elsewhere ${elsewhere}${shared ? '; the station sends the folder of the line' : ''}`,
  resolve: (history: History) => history,
  model: ({ has, wanted, elsewhere, shared }) => {
    const before = wanted.some((each) => NAMED_BEFORE.includes(each));
    const there = ELSEWHERE[elsewhere];
    // What is in each folder, or on its way there.
    const taken: Record<string, string[]> = {
      [PLACES.team.path]: [PLACES.team.holds],
      [PLACES.line.path]: [
        PLACES.line.holds,
        ...(shared ? [PLACES.station.holds] : []),
        ...(there ? [there] : []),
        ...(before ? ['uploads-retry'] : []),
      ],
      [PLACES.station.path]: [PLACES.station.holds],
    };
    const drafts = new Map<string, unknown[]>();
    const nowhere: Wanted[] = [];
    // Only what is to be forgotten is looked up, also where Spotlight may not write.
    const heldBy = wanted.map((each) =>
      each === 'to forget queues of the line' && has.line !== 'none'
        ? 'line: queues'
        : null,
    );

    for (const each of wanted) {
      const could = COULD_TAKE[each] ?? ['line'];
      const level = could.find((one) => has[one] === 'writable');

      if (!level) {
        nowhere.push(each);
        continue;
      }

      const folder = folderOf(level, shared);
      const name =
        each === 'to forget queues of the line'
          ? 'queues'
          : NAMED_BEFORE.includes(each)
            ? 'uploads-retry'
            : ['uploads-retry', 2, 3, 4, 5]
                .map((one) =>
                  one === 'uploads-retry' ? one : `uploads-retry-${one}`,
                )
                .filter((one) => !taken[folder].includes(one))[0];
      const { repository } = PLACES[level];

      taken[folder].push(name);
      drafts.set(repository, [
        ...(drafts.get(repository) ?? []),
        {
          memory: each,
          set: level,
          name,
          folder,
          file: `${folder}/${name}.md`,
          deletes: each === 'to forget queues of the line',
        },
      ]);
    }

    return { drafts: Object.fromEntries(drafts), nowhere, heldBy };
  },
  driver: noting(({ has, wanted, elsewhere, shared }, observe) => {
    const sets = [
      // Another team's, and one that was deleted, which nothing may be written to.
      setAt('team', 'writable', 'of another team', TeamId.of('team_2')),
      setAt('line', 'writable', "another team's line", TeamId.of('team_2')),
      // One that sends no folder.
      setAt('station', 'read only', 'no folder', TeamId.of('team_2'), {
        path: null,
        holds: 'pipelines',
      }),
      setAt('station', 'writable', 'deleted').delete(
        NOW,
        ChangeActor.spotlight(WORKSPACE),
      ),
      ...LEVELS.flatMap((level) => {
        const each = has[level];

        return each === 'none'
          ? []
          : [
              setAt(level, each, level, TEAM, {
                path: folderOf(level, shared),
                holds: PLACES[level].holds,
              }),
            ];
      }),
    ];
    const proposals = wanted.map(proposalOf);
    const placements = placementsOf(proposals, sets, sharedWith(elsewhere));
    const drafts = draftsOf(placements);

    observe(
      'pull requests',
      drafts.map((each) => each.repository.value),
    );
    observe('placed', {
      drafts: Object.fromEntries(
        drafts.map((each) => [
          each.repository.value,
          each.files.map(({ proposal, set, name, folder, path, deletes }) => ({
            memory: proposal.id.value,
            set: set.id.value,
            name: name.value,
            folder,
            file: path,
            deletes,
          })),
        ]),
      ),
      nowhere: placements.flatMap((each) =>
        each.kind === 'unwritable' ? [each.proposal.id.value] : [],
      ),
      heldBy: proposals.map((each) => {
        const held = holderOf(each, sets);

        return held && `${held.set.id.value}: ${held.name.value}`;
      }),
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

// ---- 2. Which apply brings a written memory in ----

// Where it was written for the set of the line, as far as Spotlight noted it.
const WRITTEN_INTO = {
  'its folder': 'memory/delivery',
  'its folder, not noted': null,
} as const;

// What the applied set sends. The files of one that sends nothing come with no folder to tell them by.
const SENDS = {
  'the same folder': { repository: 'acme/api', path: 'memory/delivery' },
  'the same folder, in other letters': {
    repository: 'Acme/API',
    path: 'memory/delivery',
  },
  'another folder': { repository: 'acme/api', path: 'memory/moved' },
  'the folder of another repository': {
    repository: 'acme/handbook',
    path: 'memory/delivery',
  },
  nothing: null,
} as const;

const STAGES = ['open', 'merged', 'closed'] as const;

// What the apply says of the file: its name came in, went, or another one came in.
const TELLS = ['came in', 'went', 'nothing of it'] as const;

interface AppliedHistory {
  readonly forgets: boolean;
  readonly into: keyof typeof WRITTEN_INTO;
  readonly stage: (typeof STAGES)[number];
  readonly own: boolean;
  readonly sends: keyof typeof SENDS;
  readonly tells: (typeof TELLS)[number];
}

const WRITTEN_AT = PullRequestUrl.of('https://github.com/acme/api/pull/6');

oracleProperty({
  id: 'memory-applied',
  law: {
    statement:
      'A written memory waits until an apply brings its file in, or takes it out when it is to be forgotten. Only an apply of the folder it was written into does, whichever set sends it. An apply of another folder does not, also when the set it was written for moved there and the folder has a file of that name. By its set alone it goes only when there is no folder to compare: the set sends none, or the folder was not noted, and then only in the repository of its pull request. One in a pull request closed without merging waits for nothing. A memory that waits keeps its name, and one to be forgotten keeps it only while its pull request is open.',
    authority:
      "MemoryProposalSet.applied: 'Settles the proposals an apply brought in: names written into its folder that now stand, or forgotten ones that went. One already merged stops keeping its name, which the memory set now holds.' MemoryProposal.reservesName: 'Keeps the name it was written under from any other memory of its folder: while its pull request is open, and once merged until an apply brings the file in'. MemoryProposal.writtenIn: 'A set that moved to another folder no longer sends what was written for it before.'",
    limits:
      'One memory and one apply. That the apply is of the folder the set sends when Spotlight hears of it, not when it was applied, is not covered.',
  },
  owns: [
    'src/contexts/memory/domain/entities/memory-proposal.entity.ts#MemoryProposal.writtenIn',
    'src/contexts/memory/domain/entities/memory-proposal.entity.ts#MemoryProposal.applied',
    'src/contexts/memory/domain/aggregates/memory-proposal-set.aggregate.ts#MemoryProposalSet.applied',
  ],
  histories: [false, true].flatMap((forgets) =>
    (['its folder', 'its folder, not noted'] as const).flatMap((into) =>
      STAGES.flatMap((stage) =>
        [true, false].flatMap((own) =>
          (
            [
              'the same folder',
              'the same folder, in other letters',
              'another folder',
              'the folder of another repository',
              'nothing',
            ] as const
          ).flatMap((sends) =>
            TELLS.map((tells): AppliedHistory => ({
              forgets,
              into,
              stage,
              own,
              sends,
              tells,
            })),
          ),
        ),
      ),
    ),
  ),
  label: ({ forgets, into, stage, own, sends, tells }) =>
    `${forgets ? 'to forget' : 'to remember'}, ${stage}, in ${into}; ${own ? 'its own set' : 'another set'} sends ${sends}: ${tells}`,
  resolve: (history: AppliedHistory) => history,
  model: ({ forgets, into, stage, own, sends, tells }) => {
    if (stage === 'closed') {
      return { state: 'closed', keepsName: false };
    }

    const sameRepository =
      sends !== 'the folder of another repository' && sends !== 'nothing';
    const noFolderToCompare =
      sends === 'nothing' ||
      (into === 'its folder, not noted' && sameRepository);
    const ofItsFolder = noFolderToCompare
      ? own
      : into === 'its folder' &&
        (sends === 'the same folder' ||
          sends === 'the same folder, in other letters');

    return ofItsFolder && tells === (forgets ? 'went' : 'came in')
      ? { state: 'merged', keepsName: false }
      : {
          state: stage === 'open' ? 'opened' : 'merged',
          keepsName: stage === 'open' || !forgets,
        };
  },
  driver: noting(({ forgets, into, stage, own, sends, tells }, observe) => {
    const proposal = proposalOf(
      forgets ? 'to forget queues of the line' : 'for the line',
    ).opened({
      setId: MemorySetId.of('line'),
      name: MemoryName.of('queues'),
      folder: WRITTEN_INTO[into],
      repository: Repository.of('acme/api'),
      pullRequest: WRITTEN_AT,
    });
    const source = SENDS[sends];
    const queues = [MemoryName.of('queues')];
    const [after] = MemoryProposalSet.rehydrate({
      id: MemoryProposalSetId.of('proposals_1'),
      taskId: TaskId.of('task_1'),
      workspaceId: WORKSPACE,
      proposals: [
        stage === 'open'
          ? proposal
          : stage === 'merged'
            ? proposal.merged(NOW)
            : proposal.closed(NOW, null),
      ],
      pullRequests: MemoryPullRequests.of([
        {
          repository: Repository.of('acme/api'),
          branch: 'spotlight/memory-task_1',
          number: 6,
          url: WRITTEN_AT,
          state: stage,
          held: false,
        },
      ]),
      job: null,
      version: 1,
      discarded: false,
      failures: [],
    }).applied({
      set: {
        id: MemorySetId.of(own ? 'line' : 'another'),
        source: source && MemorySetSource.of(source),
      },
      stood: tells === 'came in' ? queues : [MemoryName.of('others')],
      gone: tells === 'went' ? queues : [],
      at: NOW,
    }).proposals;

    observe('after', {
      state: after.state,
      keepsName: after.reservesName,
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'after',
      'only an apply of its folder brings it in',
      seen(observations, 'after'),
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
      name: 'nothing is brought in',
      law: 'only an apply of its folder brings it in',
      history: { enumerated: 0 },
      corrupt: saying('after', { state: 'opened', keepsName: true }),
    },
  ],
});

// ---- 3. What a file is named ----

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
      "memory-drafting.ts: LONGEST_DRAFTED_NAME and FALLBACK_NAME, and memory-drafting.spec.ts: 'names a file after the first words of the memory, apart from every name already taken'. memory-pull-requests.e2e-spec.ts: 'writes nothing but markdown files inside the folder, never Terraform'.",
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
