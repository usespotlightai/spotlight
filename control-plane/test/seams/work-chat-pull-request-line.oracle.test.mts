// A chat opens a pull request, and a task on a line is to follow it. The chat may name the line.
//
//   delivery and docs both work on web; no line is named  // → refused, as either could be meant
//   delivery works on web, docs opens none                // → delivery
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { NowhereToOpenAPullRequestError } from '@work/domain/exceptions/nowhere-to-open-a-pull-request.error';
import { chatPullRequestPlacement } from '@work/domain/services/chat-pull-request-placement';
import { PULL_REQUEST } from '@work/domain/value-objects/built-in-tools';
import {
  lineMapOf,
  repositoryOf,
  routesOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';

import { noting, saying, seen } from './histories';

const KEYS = ['delivery', 'docs', 'ops'] as const;

type Key = (typeof KEYS)[number];

interface LineOf {
  readonly worksOnWeb: boolean;
  // The stations that open pull requests.
  readonly opens: readonly ('build' | 'mend')[];
}

const OPENING: readonly LineOf['opens'][] = [
  [],
  ['build'],
  ['mend'],
  ['build', 'mend'],
];

const LINES: readonly LineOf[] = [true, false].flatMap((worksOnWeb) =>
  OPENING.map((opens) => ({ worksOnWeb, opens })),
);

const NAMED = [null, '', '  ', 'delivery', ' docs ', 'ops', 'none'] as const;

interface History {
  readonly lines: readonly [LineOf, LineOf, LineOf];
  readonly named: (typeof NAMED)[number];
}

const histories: readonly History[] = LINES.flatMap((one) =>
  LINES.flatMap((two) =>
    LINES.flatMap((three) =>
      NAMED.map((named): History => ({ lines: [one, two, three], named })),
    ),
  ),
);

const NO_LINE: LineOf = { worksOnWeb: false, opens: [] };

const owed = ({ lines, named }: History): string => {
  const key = (named ?? '').trim();
  const fit = KEYS.flatMap((each, index) => {
    const { worksOnWeb, opens } = lines[index] ?? NO_LINE;

    return worksOnWeb && (key === '' || each === key)
      ? opens.slice(0, 1).map((at) => `${at} of ${each}`)
      : [];
  });

  return fit.length === 1 ? fit.join('') : 'refused';
};

const lineOf = (key: Key, { worksOnWeb, opens }: LineOf) =>
  lineMapOf({
    id: LineId.of(`line_${key}`),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    key: LineKey.of(key),
    name: LineName.of(`The ${key} line`),
    repositories: [
      repositoryOf(Repository.of(worksOnWeb ? 'acme/web' : 'acme/api')),
    ],
    stations: [
      stationOf({
        id: StationId.of(`${key}_backlog`),
        key: StationKey.of('backlog'),
        name: StationName.of('Backlog'),
        position: 0,
        kind: 'backlog',
      }),
      ...(['build', 'mend'] as const).map((each, index) =>
        stationOf({
          id: StationId.of(`${key}_${each}`),
          key: StationKey.of(each),
          name: StationName.of(each),
          position: index + 1,
          harness: HarnessId.of('dev'),
          routes: routesOf({ ends: true }),
          tools: opens.includes(each) ? [PULL_REQUEST] : [],
        }),
      ),
      stationOf({
        id: StationId.of(`${key}_completed`),
        key: StationKey.of('completed'),
        name: StationName.of('Completed'),
        position: 3,
        kind: 'completed',
      }),
    ],
  });

oracleProperty({
  id: 'work-chat-pull-request-line',
  law: {
    statement:
      'The task for a pull request that a chat opens goes to the line that the chat names, or to the only one that fits, at its first station that opens pull requests. A line fits if it works on the repository and has such a station. If the named one doesn’t fit, or more than one could be meant, the chat is told so and nothing is opened.',
    authority:
      "chat-pull-request-placement.ts, in what it tells the chat: 'does not work on …, so its agents would have no checkout of it', 'no station of … opens pull requests' and 'more than one line works on …; name one with --line'.",
    limits:
      'Three lines of one team, and one repository. The words of the refusal are not here, nor is what the chat may open.',
  },
  owns: [
    'src/contexts/work/domain/services/chat-pull-request-placement.ts#chatPullRequestPlacement',
    'src/contexts/work/domain/value-objects/line-map.vo.ts#LineMap.pullRequestStation',
  ],
  histories,
  label: ({ lines, named }) =>
    `${KEYS.map((key, index) => `${key} ${lines[index]?.worksOnWeb ? 'works on web' : 'works on api'} and opens at ${lines[index]?.opens.join(' and ') || 'none'}`).join('; ')}; named ${named === null ? 'none' : `"${named}"`}`,
  model: owed,
  driver: noting(({ lines, named }: History, observe) => {
    try {
      const { line, station } = chatPullRequestPlacement(
        KEYS.map((key, index) => lineOf(key, lines[index] ?? NO_LINE)),
        Repository.of('acme/web'),
        named,
      );

      observe('outcome', `${station.key.value} of ${line.key.value}`);
    } catch (error) {
      if (!(error instanceof NowhereToOpenAPullRequestError)) {
        throw error;
      }
      observe('outcome', 'refused');
    }
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'outcome',
      'the line that is meant',
      seen(observations, 'outcome'),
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
      name: 'nothing is said',
      law: 'the line that is meant',
      history: { enumerated: 0 },
      corrupt: saying('outcome', null),
    },
  ],
});
