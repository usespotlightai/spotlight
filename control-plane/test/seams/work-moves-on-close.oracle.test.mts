// Where a task with three pull requests goes as they close. Each close arrives twice: as a happening that its line reacts
// to, and as the close itself, in any order.
//
//   api's happening, all three closed  // → moved once, to where api's happening leads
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

const LINE = lineMapOf({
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
    Reaction.of({
      happening: CLOSED,
      from: null,
      to: StationId.of('code-review'),
    }),
    Reaction.of({
      happening: MERGED,
      from: null,
      to: StationId.of('completed'),
    }),
  ],
});

const urlOf = (name: string): PullRequestUrl =>
  PullRequestUrl.of(`https://github.com/acme/${name}/pull/7`);

// Api closed without a merge, the others merged.
const NAMES = ['api', 'docs', 'web'] as const;

type Name = (typeof NAMES)[number];

const leadsTo = (name: Name): 'code-review' | 'completed' =>
  name === 'api' ? 'code-review' : 'completed';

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

const HISTORIES: readonly (readonly Arrival[])[] = [
  // Any of them late, twice or never.
  ...sequences(ARRIVING, 4),
  ...orders(ARRIVING).filter((each) => each.length > 4),
];

oracleProperty({
  id: 'work-moves-on-close',
  law: {
    statement:
      'A task leaves its station once all its pull requests are done with, each through its happening or its close, whichever comes first. Until then it holds the move of the latest happening. It moves where the happening that completes them leads, or else where the held one does, and its note names that happening. A happening of a pull request heard before moves it no further.',
    authority:
      "reaction-for.spec.ts, for two pull requests in some of the orders: 'moves on the later happening when both happenings come before both close events', 'releases the held move with the last close event when a happening never arrives', 'moves once when a close event comes before both happenings', 'routes a repeated happening of a held close no further', and 'moves once with three pull requests when a close event releases the hold before a late happening'. For the note: 'keeps the happening of a move it holds until the last pull request closes and the line makes it for that happening'.",
    limits:
      'No run works on the task, and nothing reopens; work-closes-during-a-run has those.',
  },
  owns: [
    'src/contexts/work/domain/services/reaction-for.ts#ReactionFor',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.pullRequestClosed',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.releasedHeldMove',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.holdMoveUntilPullRequestsClose',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.movedOnClose',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.keepsUnsettledPullRequestBeside',
  ],
  histories: HISTORIES,
  label: (arrivals) => arrivals.join('; ') || 'nothing',
  resolve: (arrivals) => arrivals,
  model: (arrivals) => {
    const been = ['implementation'];
    const done = new Set<Name>();
    const heard = new Set<Name>();
    let held: Name | null = null;
    const because: { why: string; happening: string }[] = [];

    for (const arrival of arrivals) {
      const { kind, name } = ARRIVALS[arrival];

      if (kind === 'happening') {
        if (heard.has(name) || been.includes('completed')) {
          continue;
        }
        heard.add(name);
        held = name;
      }
      done.add(name);
      if (held !== null && done.size === NAMES.length) {
        if (been[been.length - 1] !== leadsTo(held)) {
          been.push(leadsTo(held));
          because.push({
            why: `${held} closed.`,
            happening: (held === 'api' ? CLOSED : MERGED).value,
          });
        }
        // Each pull request that closed is done with, so what comes late of it moves nothing.
        for (const each of NAMES) {
          heard.add(each);
        }
        held = null;
      }
    }

    return { been, held: held && leadsTo(held), because };
  },
  driver: noting((arrivals, observe) => {
    let ids = 0;
    let task = Task.rehydrate({
      ...Task.add({
        line: LINE,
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
              { line: LINE, ranksAtHeldMove: [] },
              name !== 'api',
            )
          : (task.reactTo(
              ReactionFor.happened({
                task,
                line: LINE,
                payload: {
                  happening: name === 'api' ? CLOSED : MERGED,
                  summary: `${name} closed.`,
                  answers: false,
                  state: 'raised',
                  closedPullRequest: url,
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
      'moved once all pull requests are done with',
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
      law: 'moved once all pull requests are done with',
      history: { enumerated: 1 },
      corrupt: saying('moves', 'nothing'),
    },
  ],
});
