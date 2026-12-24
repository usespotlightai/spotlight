// Which runs a station's replay set holds, while its runs age and what is known of them changes between refreshes.
//
//   a run ended, 90 days pass  // → still held
//   a moment more              // → let go, for good
import type {
  Replayable,
  ReplaySet,
} from '@replays/domain/aggregates/replay-set.aggregate';
import { NOW } from '@replays/domain/replays.fake-spec';
import { refreshOf } from '@replays/domain/services/replay-set-refresh';
import { SetUsers } from '@replays/domain/value-objects/set-users.vo';
import type { UnreplayableReason } from '@replays/domain/value-objects/unreplayable-reason';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';
import {
  aSetWith,
  DAY_MS,
  heldBy,
  newestFirst,
  referencesOf,
  replayable,
  taskOf,
} from './replay-set-runs';

const DAYS_KEPT = 90;

const HAPPENINGS = [
  'another task’s first run ends',
  'a person drops the run',
  'a reflection blames its task',
  'a later reflection clears its task',
  'its change is accepted, or no longer',
  'its question turns out to have been answered',
  'its archive is gone',
  'the line gets a repository it ran without, or loses it again',
  'newer runs take its place among the recent ones',
  '45 days pass',
  'a moment passes',
] as const;

type Happening = (typeof HAPPENINGS)[number];

interface History {
  readonly startsWith: 'the run accepted' | 'the run not accepted yet';
  readonly happenings: readonly Happening[];
}

// What stands of the run after each happening.
interface Standing {
  readonly at: number;
  readonly accepted: boolean;
  readonly blamed: boolean;
  readonly answered: boolean;
  readonly unfit: boolean;
  readonly archiveGone: boolean;
  // Whether a refresh still picks from it.
  readonly recent: boolean;
  // When each other task's run ended.
  readonly others: readonly number[];
  readonly dropsNow: boolean;
}

const standingsOf = ({
  startsWith,
  happenings,
}: History): readonly Standing[] => {
  const first: Standing = {
    at: NOW.getTime(),
    accepted: startsWith === 'the run accepted',
    blamed: false,
    answered: false,
    unfit: false,
    archiveGone: false,
    recent: true,
    others: [],
    dropsNow: false,
  };
  const changeOf = (now: Standing, happening: Happening): Partial<Standing> => {
    switch (happening) {
      case 'another task’s first run ends':
        return { others: [...now.others, now.at] };
      case 'a person drops the run':
        return { dropsNow: true };
      case 'a reflection blames its task':
        return { blamed: true };
      case 'a later reflection clears its task':
        return { blamed: false };
      case 'its change is accepted, or no longer':
        return { accepted: !now.accepted };
      case 'its question turns out to have been answered':
        return { answered: true };
      case 'its archive is gone':
        return { archiveGone: true };
      case 'the line gets a repository it ran without, or loses it again':
        return { unfit: !now.unfit };
      case 'newer runs take its place among the recent ones':
        return { recent: false };
      case '45 days pass':
        return { at: now.at + 45 * DAY_MS };
      case 'a moment passes':
        return { at: now.at + 1 };
    }
  };

  return happenings.reduce<readonly Standing[]>(
    (standings, happening) => {
      const now = standings[standings.length - 1];

      return [
        ...standings,
        { ...now, dropsNow: false, ...changeOf(now, happening) },
      ];
    },
    [first],
  );
};

const RUN = 'the_run';
const otherAt = (at: number): string => `other_${at}`;

// Runs of the day before, that the set takes at no time.
const REFUSED = {
  laterRound: 'a_later_round',
  elsewhere: 'at_another_station',
  taskless: 'without_a_task',
  stationless: 'without_a_station',
} as const;

const theRunAt = (standing: Standing): Replayable => {
  const reason: UnreplayableReason | null = standing.archiveGone
    ? 'archive-gone'
    : standing.answered
      ? 'asked-a-person'
      : standing.unfit
        ? 'repository-missing'
        : null;

  return replayable(
    { name: RUN, endedAt: NOW },
    { unreplayableReason: reason, reason },
  );
};

const recentAt = (standing: Standing): readonly Replayable[] => {
  const dayBefore = new Date(NOW.getTime() - DAY_MS);

  return newestFirst([
    ...standing.others.map((endedAt, at) =>
      replayable({
        name: otherAt(at),
        endedAt: new Date(endedAt),
      }),
    ),
    ...(standing.recent ? [theRunAt(standing)] : []),
    replayable({ name: REFUSED.laterRound, endedAt: dayBefore }),
    replayable(
      { name: REFUSED.elsewhere, endedAt: dayBefore },
      { stationId: StationId.of('station_elsewhere') },
    ),
    replayable(
      { name: REFUSED.taskless, endedAt: dayBefore },
      { taskId: null },
    ),
    replayable(
      { name: REFUSED.stationless, endedAt: dayBefore },
      { stationId: null },
    ),
  ]);
};

const refreshedAt = (set: ReplaySet, standing: Standing): ReplaySet => {
  const recent = recentAt(standing);
  const names = [
    ...new Set([...recent.map((each) => each.runId.value), ...heldBy(set)]),
  ];
  const at = new Date(standing.at);

  return set.refresh(
    refreshOf(
      set,
      {
        recent,
        held: [theRunAt(standing), ...recent].filter((each) =>
          set.includes(each.runId),
        ),
      },
      {
        outcomes: new Map(names.map((name) => [name, 'accepted'])),
        references: referencesOf(
          names.filter((name) => name !== RUN || standing.accepted),
        ),
        firstRuns: new Set(names.filter((name) => name !== REFUSED.laterRound)),
      },
      at,
      new Set(standing.blamed ? [taskOf(RUN).value] : []),
    ),
    at,
    SetUsers.none(),
  );
};

oracleProperty({
  id: 'replays-set-members',
  law: {
    statement:
      'While it has room, each refresh leaves a station’s replay set with every run it may hold: the station’s first run of a task, whose task has an accepted change and was not blamed by a reflection, that ended 90 days ago or less. A run comes in only when it can be replayed and is among the recent ones the refresh picks from. One it holds stays while the line may fit it again, and goes when it went on with a person’s answer or its archive is gone, also when it is no longer a recent one. A run a person dropped never comes back; any other does once nothing speaks against it and it is a recent one. The runs it holds keep their places and new ones follow, newest first.',
    authority:
      "replay-set-refresh.spec.ts: 'picks the station’s first run of each task, never a send-back, rebase or retry round (DOP-60)', 'takes only runs whose task has an accepted change, lets go of kept ones without, and evens out the rest', 'skips runs that cannot be replayed, worked no task or worked elsewhere', 'lets go of a kept run that asked a person, and keeps one the line may still fit again', 'lets go of a kept run that can never be replayed again: %s', 'lets go of a held run that went on with an answer though it is not among the recent ones, and keeps one nothing is known of', 'lets go of a run whose task a reflection blamed, and never takes that task back', 'never takes a run that ended too long ago, so a retired run never comes back', 'never takes back a run a person dropped, and fills its place with the next eligible run'.",
    limits:
      'At most five runs that the set could hold, all accepted, so there is always room: who gets the last places is in replays-set-shares. Every pin holds: re-pinning is in replays-set-pins. That a blamed task stays out for good is the reflections’ to say, not the refresh’s: here a later one clears it. A refresh picks from the 200 newest runs of the station: which ones it is given is the service’s part, not checked here. A deleted task is in replays-set-pins.',
  },
  owns: [
    'src/contexts/replays/domain/services/replay-set-refresh.ts#refreshOf',
    'src/contexts/replays/domain/aggregates/replay-set.aggregate.ts#ReplaySet.refresh',
    'src/contexts/replays/domain/aggregates/replay-set.aggregate.ts#ReplaySet.drop',
    'src/contexts/replays/domain/aggregates/replay-set.aggregate.ts#ReplaySet.wasDropped',
  ],
  histories: (
    ['the run accepted', 'the run not accepted yet'] as const
  ).flatMap((startsWith) =>
    sequences(HAPPENINGS, startsWith === 'the run accepted' ? 4 : 3).map(
      (happenings): History => ({ startsWith, happenings }),
    ),
  ),
  label: ({ startsWith, happenings }) => [startsWith, ...happenings].join('; '),
  resolve: (history: History) => history,
  model: (history) => {
    let held: readonly string[] = [];
    let dropped = false;

    return standingsOf(history).map((standing) => {
      const isYoung = (endedAt: number): boolean =>
        standing.at - endedAt <= DAYS_KEPT * DAY_MS;

      dropped = dropped || (standing.dropsNow && held.includes(RUN));

      const mayStay =
        !dropped &&
        standing.accepted &&
        !standing.blamed &&
        !standing.answered &&
        !standing.archiveGone &&
        isYoung(NOW.getTime());
      const eligible = [
        ...standing.others.flatMap((endedAt, at) =>
          isYoung(endedAt)
            ? [{ name: otherAt(at), endedAt, comesIn: true }]
            : [],
        ),
        ...(mayStay
          ? [
              {
                name: RUN,
                endedAt: NOW.getTime(),
                comesIn: !standing.unfit && standing.recent,
              },
            ]
          : []),
      ];
      const stays = held.filter((name) =>
        eligible.some((each) => each.name === name),
      );

      held = [
        ...stays,
        ...eligible
          .filter((each) => each.comesIn && !stays.includes(each.name))
          .sort((one, other) => other.endedAt - one.endedAt)
          .map((each) => each.name),
      ];

      return held;
    });
  },
  driver: noting((history, observe) => {
    let set = aSetWith([], NOW);

    observe(
      'held',
      standingsOf(history).map((standing) => {
        const run = RunId.of(RUN);

        if (standing.dropsNow && set.includes(run)) {
          set = set.drop(run, new Date(standing.at), SetUsers.none());
        }
        set = refreshedAt(set, standing);

        return heldBy(set);
      }),
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'held',
      'the set holds the runs it may',
      seen(observations, 'held'),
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
      name: 'it holds nothing',
      law: 'the set holds the runs it may',
      history: { enumerated: 0 },
      corrupt: saying('held', [[]]),
    },
  ],
});
