// Where a task with three pull requests goes as they close. Each close arrives twice: as a happening that its line reacts
// to, and as the close itself, in any order.
//
//   docs merges, web merges, api closes last and the line keeps it here  // → stays, and a person is asked
//   api closes, docs merges, web merges last                             // → moved once, to where a merge leads
import { Happening } from '@shared-kernel/domain/value-objects/happening.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { ReactionFor } from '@work/domain/services/reaction-for';
import {
  lineMapOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { OwnedPullRequest } from '@work/domain/value-objects/owned-pull-request.vo';
import { Reaction } from '@work/domain/value-objects/reaction.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';

import { noting, orders, saying, seen, sequences } from './histories';

const NOW = new Date(Date.UTC(2026, 8, 29, 12));
const CLOSED = Happening.of('github.pull_request.closed-unmerged');
const MERGED = Happening.of('github.pull_request.merged');

const stationAt = (
  key: string,
  position: number,
  kind: 'backlog' | 'work' | 'completed' = 'work',
) =>
  stationOf({
    id: StationId.of(key),
    key: StationKey.of(key),
    name: StationName.of(key),
    position,
    color: '#a3a8b0',
    harness: kind === 'work' ? HarnessId.of('dev') : undefined,
    kind,
  });

type Destination = 'implementation' | 'code-review' | 'completed';

interface Rules {
  // Where the line leads a close without a merge, and a merge. Null: it has no rule for it.
  readonly closed: Destination | null;
  readonly merged: Destination | null;
}

const RULES = {
  'closes lead to Code Review': { closed: 'code-review', merged: 'completed' },
  'closes stay here': { closed: 'implementation', merged: 'completed' },
  'no rule for closes': { closed: null, merged: 'completed' },
  'closes complete': { closed: 'completed', merged: 'completed' },
  'no rule for merges': { closed: 'code-review', merged: null },
} as const satisfies Record<string, Rules>;

type Ruled = keyof typeof RULES;

const RULED = [
  'closes lead to Code Review',
  'closes stay here',
  'no rule for closes',
  'closes complete',
  'no rule for merges',
] as const satisfies readonly Ruled[];

const lineWith = ({ closed, merged }: Rules): LineMap =>
  lineMapOf({
    id: LineId.of('line_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    key: LineKey.of('delivery'),
    name: LineName.of('Delivery'),
    stations: [
      stationAt('backlog', 0, 'backlog'),
      stationAt('implementation', 1),
      stationAt('code-review', 2),
      stationAt('completed', 3, 'completed'),
    ],
    reactions: [
      { happening: CLOSED, to: closed },
      { happening: MERGED, to: merged },
    ].flatMap(({ happening, to }) =>
      to ? [Reaction.of({ happening, from: null, to: StationId.of(to) })] : [],
    ),
  });

const urlOf = (name: string): PullRequestUrl =>
  PullRequestUrl.of(`https://github.com/acme/${name}/pull/7`);

// Api closed without a merge, the others merged.
const NAMES = ['api', 'docs', 'web'] as const;

type Name = (typeof NAMES)[number];

const ARRIVALS = {
  'api happening': { kind: 'happening', name: 'api' },
  'docs happening': { kind: 'happening', name: 'docs' },
  'web happening': { kind: 'happening', name: 'web' },
  'api closed': { kind: 'closed', name: 'api' },
  'docs closed': { kind: 'closed', name: 'docs' },
  'web closed': { kind: 'closed', name: 'web' },
} as const;

type Arrival = keyof typeof ARRIVALS;

const ARRIVING = [
  'api happening',
  'docs happening',
  'web happening',
  'api closed',
  'docs closed',
  'web closed',
] as const satisfies readonly Arrival[];

interface History {
  readonly ruled: Ruled;
  readonly arrivals: readonly Arrival[];
}

const HISTORIES: readonly History[] = [
  // Any of them late, twice or never.
  ...sequences(ARRIVING, 4),
  ...orders(ARRIVING).filter((each) => each.length > 4),
].flatMap((arrivals) => RULED.map((ruled) => ({ ruled, arrivals })));

const historyOf = (ruled: Ruled, ...arrivals: readonly Arrival[]): number =>
  HISTORIES.findIndex(
    (each) => each.ruled === ruled && each.arrivals.join() === arrivals.join(),
  );

oracleProperty({
  id: 'work-moves-on-close',
  law: {
    statement:
      'The close that settles the last pull request of a task decides where the task goes. A pull request is done with through its close, or through its happening where the line has a rule for it or it closed without a merge. While another is not, the task holds the move of the latest happening that leads elsewhere, and a close that keeps the task here drops that move. As the last happening comes, the task goes where the line leads it. Where the line keeps it here for a close without a merge, or has no rule for one, a person is asked. As the last close comes before its happening, the held move is made if the line leads that close to the same station, or has no rule for a merge. Otherwise it is dropped, and the happening decides. The note of a move names the happening that asked for it. A happening of a pull request heard before moves the task no further.',
    authority:
      "reaction-for.spec.ts, for two pull requests in some of the orders: 'moves on the later happening when both happenings come before both close events', 'drops the held move with the last close event when the line leads that close elsewhere, and its happening decides', 'asks a person when the last pull request closes unmerged and %s', 'moves once when a close event comes before both happenings', 'routes a repeated happening of a held close no further', and 'moves once with three pull requests when a close event releases the hold before a late happening'. For the note: 'keeps the happening of a move it holds until the last pull request closes and the line makes it for that happening'.",
    limits:
      'No run works on the task, and nothing reopens; work-closes-during-a-run has those. A happening that comes after all pull requests are done with is taken as the last one, also when it is of an earlier close: so the late happening of an earlier merge can complete a task after a person was asked. When the last close comes and its happening never does, the task stays and nobody is asked.',
  },
  owns: [
    'src/contexts/work/domain/services/reaction-for.ts#happened',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.pullRequestClosed',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.releasedHeldMove',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.holdMoveUntilPullRequestsClose',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.movedOnClose',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.keepsUnsettledPullRequestBeside',
  ],
  histories: HISTORIES,
  label: ({ ruled, arrivals }) =>
    `${ruled}: ${arrivals.join('; ') || 'nothing'}`,
  resolve: (history) => history,
  model: ({ ruled, arrivals }) => {
    const rules: Rules = RULES[ruled];
    const been: Destination[] = ['implementation'];
    const done = new Set<Name>();
    const heard = new Set<Name>();
    let held: { readonly to: Destination; readonly by: Name } | null = null;
    let asked = false;
    const because: { why: string; happening: string }[] = [];
    const goes = (to: Destination, by: Name) => {
      if (been[been.length - 1] !== to) {
        been.push(to);
        because.push({
          why: `${by} closed.`,
          happening: (by === 'api' ? CLOSED : MERGED).value,
        });
        asked = false;
      }
      // Each pull request that closed is done with, so what comes late of it moves nothing.
      for (const each of NAMES) {
        heard.add(each);
      }
    };

    for (const arrival of arrivals) {
      const { kind, name } = ARRIVALS[arrival];
      const merged = name !== 'api';
      const to = merged ? rules.merged : rules.closed;
      const before = held;

      if (been.includes('completed')) {
        break;
      }
      if (kind === 'closed') {
        const settles = !done.has(name) && done.size === NAMES.length - 1;

        done.add(name);
        if (settles) {
          held = null;
          if (before && (to === null ? merged : to === before.to)) {
            goes(before.to, before.by);
          }
        }
        continue;
      }
      // With no rule for it, the happening of a merge says nothing. One that a rule takes counts once.
      if (to === null ? merged : heard.has(name)) {
        continue;
      }
      heard.add(name);
      done.add(name);
      held = null;
      if (to === null) {
        asked = true;
      } else if (done.size < NAMES.length) {
        held = to === 'implementation' ? null : { to, by: name };
      } else if (to === 'implementation') {
        asked ||= !merged;
      } else {
        goes(to, name);
      }
    }

    return { been, held: held?.to ?? null, asked, because };
  },
  driver: noting(({ ruled, arrivals }, observe) => {
    const line = lineWith(RULES[ruled]);
    let ids = 0;
    let task = Task.rehydrate({
      ...Task.add({
        line,
        at: StationId.of('implementation'),
        title: TaskTitle.of('Retry uploads'),
        rank: TaskRank.of('i'),
        now: NOW,
        newId: () => {
          ids += 1;

          return `task_${ids}`;
        },
      }),
      ownedPullRequests: NAMES.map((each) =>
        OwnedPullRequest.of(urlOf(each), NOW),
      ),
    });
    const been = [task.stationId.value];

    for (const arrival of arrivals) {
      const { kind, name } = ARRIVALS[arrival];
      const url = urlOf(name);

      task =
        kind === 'closed'
          ? task.pullRequestClosed(
              url,
              NOW,
              { line, ranksAtHeldMove: [] },
              name !== 'api',
            )
          : (task.reactTo(
              ReactionFor.happened({
                task,
                line,
                payload: {
                  happening: name === 'api' ? CLOSED : MERGED,
                  summary: `${name} closed.`,
                  answers: false,
                  state: 'raised',
                  closedPullRequest: url,
                  closedUnmerged: name === 'api',
                },
                anchor: null,
              }),
              {
                at: NOW,
                voice: Voice.world(),
                attachments: [],
                ranksAtDestination: [],
                members: TeamMembers.of([]),
              },
            ) ?? task);
      if (been[been.length - 1] !== task.stationId.value) {
        been.push(task.stationId.value);
      }
    }

    observe('moves', {
      been,
      held: task.moveHeldTo?.value ?? null,
      asked: task.awaitingReview,
      because: task.notes.flatMap(({ move }) =>
        move
          ? [{ why: move.why, happening: move.happening?.value ?? null }]
          : [],
      ),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'moves',
      'the last pull request decides',
      seen(observations, 'moves'),
      expected,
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
      name: 'nothing is told',
      law: 'the last pull request decides',
      history: { enumerated: 1 },
      corrupt: saying('moves', 'nothing'),
    },
    {
      name: 'the held completion wins over the last close',
      law: 'the last pull request decides',
      history: {
        enumerated: historyOf(
          'closes stay here',
          'docs happening',
          'docs closed',
          'web closed',
          'api closed',
        ),
      },
      corrupt: saying('moves', {
        been: ['implementation', 'completed'],
        held: null,
        asked: false,
        because: [{ why: 'docs closed.', happening: MERGED.value }],
      }),
    },
  ],
});
