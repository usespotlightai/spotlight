// Where filing sends a pattern that is linked under another: with its lead while the lead takes it, else on its own.
//
//   the lead waits for a search, the pattern is of the code, one station    // → the search of the lead
//   the same at two stations                                                // → a task of its own
//   the lead is filed to a task, the pattern waits                          // → it joins that task
//   a person dismissed the lead                                             // → on its own
import type {
  Pattern,
  PatternLink,
} from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  fileableKindOf,
  filingKindOf,
  filingLeadOf,
  followersFiledWith,
  joinedLeadFiling,
  leadFirst,
  leadOf,
  linkGroupOf,
  linkRouteOf,
  searchAskerOf,
} from '@maintenance/domain/services/pattern-links';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

// ---- A lead, a pattern and one more that may follow it ----

const KINDS = ['task', 'search', 'team'] as const;

const STATES = [
  'is watched',
  'waits for the team',
  'waits for the team, but may not be filed now',
  'is filed',
  'is done',
] as const;

interface One {
  readonly files: (typeof KINDS)[number];
  readonly state: (typeof STATES)[number];
}

const ONES: readonly One[] = KINDS.flatMap((files) =>
  STATES.map((state) => ({ files, state })),
);

interface History {
  readonly lead: One;
  readonly pattern: One;
  readonly linked: 'to the lead' | 'to one that is gone' | 'to none';
  // The third pattern, always of the code: whether it follows the lead too, and waits.
  readonly third: 'follows, waits' | 'follows, is done' | 'on its own';
  readonly sameStation: boolean;
}

const HISTORIES: readonly History[] = ONES.flatMap((lead) =>
  ONES.flatMap((pattern) =>
    (['to the lead', 'to one that is gone', 'to none'] as const).flatMap(
      (linked) =>
        (['follows, waits', 'follows, is done', 'on its own'] as const).flatMap(
          (third) =>
            [true, false].map((sameStation) => ({
              lead,
              pattern,
              linked,
              third,
              sameStation,
            })),
        ),
    ),
  ),
);

// ---- The model ----

interface Expected {
  readonly group: readonly string[];
  readonly filesTo: string;
  // What a filing asks for; a pattern for the team to change is not filed.
  readonly filed: string;
  readonly taskUnder: string;
  readonly searchAskedBy: string;
  readonly route: string | null;
  readonly joins: string | null;
  // Those that go into the task of the lead with it.
  readonly withLead: readonly string[];
  readonly listed: readonly string[];
}

const ofCode = (one: One): boolean => one.files === 'task';

const canGo = ({ lead, pattern, linked, sameStation }: History): boolean => {
  if (
    linked !== 'to the lead' ||
    lead.files === 'team' ||
    pattern.files === 'team' ||
    lead.state === 'is done'
  ) {
    return false;
  }

  // A task already filed is for the code; a search serves its own station.
  if (lead.state === 'is filed' && ofCode(lead)) {
    return ofCode(pattern);
  }

  return ofCode(lead) ? ofCode(pattern) : sameStation;
};

const expectedOf = (history: History): Expected => {
  const { lead, pattern, linked, third } = history;
  const follows = linked === 'to the lead';
  const thirdFollows = third !== 'on its own';
  const goes = canGo(history);
  const filesTo = goes ? lead.files : pattern.files;
  const group = follows
    ? ['lead', 'pattern', ...(thirdFollows ? ['third'] : [])]
    : ['pattern'];
  const couldBeFiled =
    pattern.state === 'waits for the team' || pattern.state === 'is watched';
  const joining = goes && pattern.state === 'waits for the team';
  const routeOf = (): string | null => {
    if (!follows) {
      return null;
    }

    if (lead.files !== 'search') {
      return 'One task, since each cause is in the code';
    }

    return thirdFollows || pattern.files !== 'search'
      ? 'One station search, since one cause is in the station config'
      : 'One station search, as all are about its config';
  };
  const joinsOf = (): string | null => {
    if (!joining || lead.state !== 'is filed') {
      return null;
    }

    if (ofCode(lead)) {
      return 'the task';
    }

    return lead.files === 'search' ? 'the search' : null;
  };

  return {
    group,
    filesTo,
    filed: filesTo === 'team' ? 'refused' : filesTo,
    taskUnder: goes && ofCode(lead) ? 'lead' : 'pattern',
    searchAskedBy: goes && lead.files === 'search' ? 'lead' : 'pattern',
    route: routeOf(),
    joins: joinsOf(),
    withLead: [
      ...(follows && couldBeFiled ? ['pattern'] : []),
      ...(third === 'follows, waits' ? ['third'] : []),
    ],
    listed: [
      'lead',
      ...(linked === 'to none' ? ['pattern'] : []),
      ...(thirdFollows ? [] : ['third']),
      ...(linked === 'to none' ? [] : ['pattern']),
      ...(thirdFollows ? ['third'] : []),
    ],
  };
};

// ---- The driver ----

const NOW = new Date('2026-12-16T10:00:00.000Z');

const LEAD_TASK = TaskId.of('task_of_the_lead');

const linkTo = (to: string): PatternLink => ({
  to: PatternId.of(to),
  reason: 'Seen in the same 2 runs',
  at: NOW,
});

// What a pattern joined, as the driver hears it.
type Joined = (what: string) => Pattern;

const patternOf = (
  name: string,
  { files, state }: One,
  station: string,
  link: PatternLink | null,
  joined: Joined,
): Pattern => {
  const stationId = StationId.of(station);
  const filed = state === 'is filed';

  return partial<Pattern>({
    id: PatternId.of(name),
    filesTo: files,
    link,
    state: (
      {
        'is watched': 'watching',
        'waits for the team': 'surfaced',
        'waits for the team, but may not be filed now': 'surfaced',
        'is filed': files === 'search' ? 'fixing' : 'filed',
        'is done': 'resolved',
      } as const
    )[state],
    fixedIn:
      files === 'task' && (filed || state === 'is done') ? LEAD_TASK : null,
    leadsSearch: filed && files === 'search',
    mainStation: stationId,
    stationToSearch: stationId,
    filingBlock: () =>
      state === 'waits for the team, but may not be filed now'
        ? 'search-asked'
        : null,
    filed: (route) =>
      joined(
        route.kind === 'task' && route.taskId.equals(LEAD_TASK)
          ? 'the task'
          : 'another route',
      ),
    searchJoined: (lead) =>
      joined(lead.id.value === 'lead' ? 'the search' : 'another search'),
  });
};

const observed = (history: History): Expected => {
  const { linked, third, sameStation } = history;
  let joins: string | null = null;
  const joined: Joined = (what) => {
    joins = what;

    return partial<Pattern>({});
  };
  const links = {
    'to the lead': linkTo('lead'),
    'to one that is gone': linkTo('gone'),
    'to none': null,
  };
  const lead = patternOf('lead', history.lead, 'station_build', null, joined);
  const pattern = patternOf(
    'pattern',
    history.pattern,
    sameStation ? 'station_build' : 'station_review',
    links[linked],
    joined,
  );
  const other = patternOf(
    'third',
    {
      files: 'task',
      state: third === 'follows, is done' ? 'is done' : 'waits for the team',
    },
    'station_build',
    third === 'on its own' ? null : linkTo('lead'),
    joined,
  );
  const line = [pattern, other, lead];
  const names = (patterns: readonly Pattern[]): string[] =>
    patterns.map((each) => each.id.value);
  const filedKind = (): string => {
    try {
      return fileableKindOf(pattern, line);
    } catch {
      return 'refused';
    }
  };
  const group = names(linkGroupOf(pattern, line));

  // Spotlight asks this only of a pattern it just linked, so of one its lead takes.
  if (canGo(history)) {
    joinedLeadFiling(pattern, leadOf(pattern, line), NOW);
  }

  return {
    group,
    filesTo: filingKindOf(pattern, line),
    filed: filedKind(),
    taskUnder: filingLeadOf(pattern, line).id.value,
    searchAskedBy: searchAskerOf(pattern, line).id.value,
    route: linkRouteOf(pattern, line),
    joins,
    withLead: names(followersFiledWith(lead, line, NOW)),
    listed: names(leadFirst(line)),
  };
};

oracleProperty({
  id: 'maintenance-linked-filing',
  law: {
    statement:
      'A pattern linked under a lead is filed where the lead goes while the lead takes it, and on its own once the lead is done, goes elsewhere or is gone. When it waits for the team and the lead takes it, it joins the task or the search that the lead has already, unless it may not be filed now. The followers of a lead that wait and may be filed go into its task with it. A pattern for the team to change is never filed. What the reader sees is the lead first, and one line that says where they all go.',
    authority:
      "pattern-links.spec.ts: 'puts a waiting follower into the task its lead is filed to, and only while the lead is filed', 'files with the lead only the followers that wait and could be filed now', 'lists the patterns filed to one task with the lead first', 'sends the whole link to one station search, and says why in one line', 'files a link of patterns from the code to one task, and says so' and 'has a waiting pattern join the search its lead asked for, and follow that search'.",
    limits:
      'One lead with at most two that follow it. Which patterns are linked is not checked here. The one line of a link that Spotlight no longer files together still says where the lead goes. Among those not linked, or all linked, the order of the ids decides.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/pattern-links.ts#followersOf',
    'src/contexts/maintenance/domain/services/pattern-links.ts#leadOf',
    'src/contexts/maintenance/domain/services/pattern-links.ts#linkGroupOf',
    'src/contexts/maintenance/domain/services/pattern-links.ts#leadTaskOf',
    'src/contexts/maintenance/domain/services/pattern-links.ts#joinedLeadFiling',
    'src/contexts/maintenance/domain/services/pattern-links.ts#filingKindOf',
    'src/contexts/maintenance/domain/services/pattern-links.ts#fileableKindOf',
    'src/contexts/maintenance/domain/services/pattern-links.ts#filingLeadOf',
    'src/contexts/maintenance/domain/services/pattern-links.ts#searchAskerOf',
    'src/contexts/maintenance/domain/services/pattern-links.ts#linkRouteOf',
    'src/contexts/maintenance/domain/services/pattern-links.ts#followersFiledWith',
    'src/contexts/maintenance/domain/services/pattern-links.ts#leadFirst',
  ],
  histories: HISTORIES,
  label: ({ lead, pattern, linked, third, sameStation }) =>
    `the lead goes to a ${lead.files} and ${lead.state}; the pattern goes to a ${pattern.files}, ${pattern.state}, is linked ${linked}, at ${sameStation ? 'the same station' : 'another station'}; the third ${third}`,
  model: expectedOf,
  driver: noting((history, observe) => {
    observe('filing', observed(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'filing',
      'with the lead while it takes it, else on its own',
      seen(observations, 'filing'),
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
      name: 'it is filed nowhere',
      law: 'with the lead while it takes it, else on its own',
      history: { enumerated: 0 },
      corrupt: saying('filing', null),
    },
  ],
});
