// When Spotlight searches again for a usage pattern: a finding counts all its tasks together, so only those above the count at the end of the last search are new.
//
//   found on 3 tasks when the search ended, on 6 now    // → searched again
//   found on 3 tasks when the search ended, on 5 now    // → not yet
//   found on 5 tasks when the search ended, on 9 now    // → not yet
import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { searchAgainOf } from '@maintenance/domain/services/search-again';
import { searchEvidenceOf } from '@maintenance/domain/services/search-evidence';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

// ---- A finding, and the tasks it was found on ----

interface History {
  readonly atTheEnd: number;
  readonly now: number;
  // Whether its example runs still name a task: without one a search has nothing to compare on but the success of the station.
  readonly namesTasks: boolean;
  readonly hours: number;
}

const HISTORIES: readonly History[] = [3, 4, 5, 8].flatMap((atTheEnd) =>
  [3, 4, 5, 6, 7, 8, 9, 10, 15, 16, 17].flatMap((now) =>
    [false, true].flatMap((namesTasks) =>
      [23, 24, 100].map((hours) => ({ atTheEnd, now, namesTasks, hours })),
    ),
  ),
);

// ---- The model ----

const expectedOf = ({ atTheEnd, now, hours }: History): unknown =>
  hours >= 24 && now >= 2 * atTheEnd
    ? { kind: 'evidence', seen: atTheEnd, since: now - atTheEnd }
    : null;

// ---- The driver ----

const HOUR_MS = 3_600_000;

const ENDED = Date.parse('2026-12-03T07:00:00.000Z');

const at = (hours: number): Date => new Date(ENDED + hours * HOUR_MS);

const findingOf = (tasks: number, namesTasks: boolean): UsageFinding =>
  UsageFinding.found({
    detector: 'failing-tool-call',
    stationId: StationId.of('station_build'),
    subject: JSON.stringify(['bash', null, 'No such tool available: bash']),
    summary: `Runs fail bash on ${tasks} tasks`,
    proposal: null,
    measure: { value: tasks, threshold: 3, unit: 'tasks', currency: null },
    runs: tasks,
    tasks,
    from: at(-72),
    to: at(-48),
    agentFingerprint: null,
    facts: [],
    examples: namesTasks
      ? [
          {
            runId: RunId.of('run_1'),
            taskId: TaskId.of('task_1'),
            beganAt: at(-72),
            note: 'Failed, then 6 more steps',
            output: null,
            steps: [],
          },
        ]
      : [],
    namedTasks: namesTasks
      ? [{ taskId: TaskId.of('task_1'), name: 'Write the README' }]
      : [],
  });

const asked = ({ atTheEnd, now, namesTasks, hours }: History): unknown => {
  const searched = Pattern.ofFinding({
    id: PatternId.of('pattern_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    lineId: LineId.of('line_1'),
    finding: findingOf(atTheEnd, true),
    now: at(-48),
    surfaces: true,
  })
    .claimedForSearch(at(-47))
    .filedToSearch(at(-47), at(-47));

  return searchAgainOf(
    searched
      .searchEnded(
        'No candidate did better.',
        at(0),
        'team',
        searchEvidenceOf(searched)?.code ?? null,
      )
      .measured(findingOf(now, namesTasks), at(20), true),
    at(hours),
  );
};

oracleProperty({
  id: 'maintenance-usage-search-again',
  law: {
    statement:
      'Spotlight searches again for a usage pattern, a day after its search ended with a verdict at the earliest, once it is found on twice the tasks it was found on when that search ended. When none of its tasks is named any more, a search could compare only on the success of the station; that alone is no reason to search.',
    authority:
      "search-again.spec.ts: 'weighs a usage pattern by the tasks it was found on when its search ended' and 'searches again once the pattern showed on at least as many new tasks at the station as that search saw, and on 3 or more'.",
    limits:
      'One finding of a failing call, found on at least three tasks, compared on its own signal.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/search-again.ts#tasksAround',
    'src/contexts/maintenance/domain/services/search-again.ts#searchAgainOf',
  ],
  histories: HISTORIES,
  label: ({ atTheEnd, now, namesTasks, hours }) =>
    `found on ${atTheEnd} tasks when the search ended, on ${now} now, ${namesTasks ? 'some' : 'none'} of them named, ${hours} hours later`,
  model: expectedOf,
  driver: noting((history, observe) => {
    observe('again', asked(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'again',
      'searched again on twice the tasks',
      seen(observations, 'again'),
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
      name: 'it searches again within a day',
      law: 'searched again on twice the tasks',
      history: { enumerated: 0 },
      corrupt: saying('again', { kind: 'evidence', seen: 3, since: 0 }),
    },
  ],
});
