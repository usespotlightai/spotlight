// Who sees an inbox request, how it reaches them, and what they can do with it.
//
//   memories, no assignee, a workspace admin   // → sees it, reached as neither
//   alert, someone else is the assignee, a member of the team  // → sees it, can resolve it
//   memories, someone else is the assignee, a member of the team  // → does not see it
//   memories, no assignee, someone who only sees the team     // → sees it, is not told of it
//   memories, the assignee cannot act on the team, a member of it  // → sees it, reached as the team
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { InboxRequest } from '@work/domain/aggregates/inbox-request.aggregate';
import { TeamMembershipRequiredError } from '@work/domain/exceptions/team-membership-required.error';
import {
  INBOX_REQUEST_FORMS,
  type InboxRequestForm,
} from '@work/domain/value-objects/inbox-request-form';
import { TeamActors } from '@work/domain/value-objects/team-actors.vo';
import { TeamStanding } from '@work/domain/value-objects/team-standing.vo';

import { noting, saying, seen } from './histories';

const NOW = new Date(Date.UTC(2026, 8, 27, 10));
const VIEWER = UserId.of('user_ada');

const STANDINGS = {
  'is on the team': { seesTeam: true, actsOnTeam: true, memberOfTeam: true },
  'acts on the team as an admin': {
    seesTeam: true,
    actsOnTeam: true,
    memberOfTeam: false,
  },
  'only sees the team': {
    seesTeam: true,
    actsOnTeam: false,
    memberOfTeam: false,
  },
  'does not see the team': {
    seesTeam: false,
    actsOnTeam: false,
    memberOfTeam: false,
  },
} as const;

const WHO = [
  'is on the team',
  'acts on the team as an admin',
  'only sees the team',
  'does not see the team',
] as const satisfies readonly (keyof typeof STANDINGS)[];

const ASSIGNEES = [
  'the viewer',
  'someone else',
  'someone who cannot act',
  'nobody',
] as const;

const ASSIGNED = {
  'the viewer': VIEWER,
  'someone else': UserId.of('user_bea'),
  'someone who cannot act': UserId.of('user_cal'),
  nobody: null,
} as const;
const CLOSED = ['open', 'closed by the asker', 'closed by a person'] as const;

interface History {
  readonly form: InboxRequestForm;
  readonly who: (typeof WHO)[number];
  readonly assignee: (typeof ASSIGNEES)[number];
  readonly closed: (typeof CLOSED)[number];
  readonly read: boolean;
}

const HISTORIES: readonly History[] = INBOX_REQUEST_FORMS.flatMap((form) =>
  WHO.flatMap((who) =>
    ASSIGNEES.flatMap((assignee) =>
      CLOSED.flatMap((closed) =>
        [false, true].map((read) => ({ form, who, assignee, closed, read })),
      ),
    ),
  ),
);

interface Expected {
  readonly sees: boolean;
  readonly listed: boolean;
  readonly reachedAs: ReturnType<typeof InboxRequest.standingOf>;
  readonly isTold: boolean;
  // Only because the assignee cannot act.
  readonly instead: boolean;
  readonly can: readonly string[];
  readonly acting: 'may' | 'must join' | 'unseen';
  readonly unread: boolean;
}

const actingOf = (team: TeamStanding): Expected['acting'] => {
  const unseen = new Error('unseen');

  try {
    InboxRequest.assertActedOnBy(team, () => unseen);

    return 'may';
  } catch (error) {
    if (error === unseen) {
      return 'unseen';
    }
    if (error instanceof TeamMembershipRequiredError) {
      return 'must join';
    }
    throw error;
  }
};

oracleProperty({
  id: 'work-inbox-request-audience',
  law: {
    statement:
      'An alert is for everyone who acts on the team, whoever has the task. Any other request is for the assignee of its task alone, or for everyone who sees the team while the task has none. An assignee who cannot act on the team counts as none. The inbox lists every request that a person sees. It reaches a person as the assignee of the task, or, while nobody is, as the team: an alert everyone who acts on the team, another request the members. Whoever sees an open request and acts on the team is told of it, also of an alert on the task of a colleague; someone who only sees the team is not. A request other than an alert is shown to the others only because the assignee cannot act, when the task has such an assignee. Whoever acts on the team can resolve an open request and open a closed one again; with the item of its task, only one that a person closed. Someone who only sees the team is told to join it, and someone who does not is told nothing of the request. It is unread until the person reads it or it closes.',
    authority:
      "inbox-request.aggregate.spec.ts: 'who sees it', 'how it reaches a person', 'who can resolve or reopen it' and 'reopens with its task’s item only where a person resolved it'. That the inbox lists each request a person sees is how inbox.reader.ts uses audienceOf before it asks visibleTo.",
    limits:
      'The rules of the domain only: that the inbox and its commands ask them is not checked.',
  },
  owns: [
    'src/contexts/work/domain/aggregates/inbox-request.aggregate.ts#InboxRequest.visibleTo',
    'src/contexts/work/domain/aggregates/inbox-request.aggregate.ts#InboxRequest.audienceOf',
    'src/contexts/work/domain/aggregates/inbox-request.aggregate.ts#InboxRequest.standingOf',
    'src/contexts/work/domain/aggregates/inbox-request.aggregate.ts#InboxRequest.waitsFor',
    'src/contexts/work/domain/aggregates/inbox-request.aggregate.ts#InboxRequest.standsIn',
    'src/contexts/work/domain/aggregates/inbox-request.aggregate.ts#InboxRequest.resolvableBy',
    'src/contexts/work/domain/aggregates/inbox-request.aggregate.ts#InboxRequest.reopenableBy',
    'src/contexts/work/domain/aggregates/inbox-request.aggregate.ts#InboxRequest.reopensWithItem',
    'src/contexts/work/domain/aggregates/inbox-request.aggregate.ts#InboxRequest.assertActedOnBy',
    'src/contexts/work/domain/aggregates/inbox-request.aggregate.ts#InboxRequest.unread',
  ],
  histories: HISTORIES,
  label: ({ form, who, assignee, closed, read }) =>
    `${form}, ${closed}, ${assignee} is the assignee, the viewer ${who}${read ? ' and read it' : ''}`,
  model: ({ form, who, assignee, closed, read }): Expected => {
    const acts =
      who === 'is on the team' || who === 'acts on the team as an admin';
    const seesTeam = who !== 'does not see the team';
    const has =
      assignee === 'someone who cannot act' ||
      (assignee === 'the viewer' && !acts)
        ? 'nobody'
        : assignee;
    const sees =
      form === 'alert'
        ? acts
        : has === 'the viewer' || (has === 'nobody' && seesTeam);
    const forTeam = form === 'alert' ? acts : who === 'is on the team';

    return {
      sees,
      listed: true,
      reachedAs:
        has === 'the viewer'
          ? 'assignee'
          : has === 'nobody' && forTeam
            ? 'team'
            : null,
      isTold: closed === 'open' && sees && acts,
      instead:
        form !== 'alert' &&
        (assignee === 'someone who cannot act' ||
          (assignee === 'the viewer' && !acts)),
      can: !acts
        ? []
        : closed === 'open'
          ? ['resolve']
          : closed === 'closed by a person'
            ? ['reopen', 'reopen with its item']
            : ['reopen'],
      acting: acts ? 'may' : seesTeam ? 'must join' : 'unseen',
      unread: !read && closed === 'open',
    };
  },
  driver: noting(({ form, who, assignee, closed, read }, observe) => {
    const team = TeamStanding.of(STANDINGS[who]);
    const resolvedAt = closed === 'open' ? null : NOW;
    const visibility = {
      form,
      viewer: VIEWER,
      assignee: ASSIGNED[assignee],
      team,
      actors: TeamActors.of([
        ASSIGNED['someone else'],
        ...(team.actsOnTasks ? [VIEWER] : []),
      ]),
    };
    const sees = InboxRequest.visibleTo(visibility);
    const audience = InboxRequest.audienceOf(VIEWER);
    const shown: Expected = {
      sees,
      listed:
        !sees ||
        audience.formsForTeamActors.includes(form) ||
        (visibility.actors
          .assigneeWhoCounts(visibility.assignee)
          ?.equals(audience.assignee) ??
          audience.unassigned),
      reachedAs: InboxRequest.standingOf(visibility),
      isTold: InboxRequest.waitsFor(visibility, resolvedAt),
      instead: InboxRequest.standsIn(visibility),
      can: [
        ...(InboxRequest.resolvableBy(team, resolvedAt) ? ['resolve'] : []),
        ...(InboxRequest.reopenableBy(team, resolvedAt) ? ['reopen'] : []),
        ...(InboxRequest.reopensWithItem(team, {
          at: resolvedAt,
          byAPerson: closed === 'closed by a person',
        })
          ? ['reopen with its item']
          : []),
      ],
      acting: actingOf(team),
      unread: InboxRequest.unread({ readAt: read ? NOW : null, resolvedAt }),
    };

    observe('shown', shown);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'shown',
      'who sees it, is reached by it and can act on it',
      seen(observations, 'shown'),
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
      name: 'an outsider sees it',
      law: 'who sees it, is reached by it and can act on it',
      history: {
        enumerated: HISTORIES.findIndex(
          (each) =>
            each.who === 'does not see the team' && each.assignee === 'nobody',
        ),
      },
      corrupt: saying('shown', {
        sees: true,
        listed: true,
        reachedAs: null,
        isTold: false,
        instead: false,
        can: [],
        acting: 'unseen',
        unread: true,
      }),
    },
    {
      name: 'a member hears nothing of an alert on the task of a colleague',
      law: 'who sees it, is reached by it and can act on it',
      history: {
        enumerated: HISTORIES.findIndex(
          (each) =>
            each.form === 'alert' &&
            each.who === 'is on the team' &&
            each.assignee === 'someone else',
        ),
      },
      corrupt: saying('shown', {
        sees: true,
        listed: true,
        reachedAs: null,
        isTold: false,
        instead: false,
        can: ['resolve'],
        acting: 'may',
        unread: true,
      }),
    },
    {
      name: 'someone who only sees the team is told of its memories',
      law: 'who sees it, is reached by it and can act on it',
      history: {
        enumerated: HISTORIES.findIndex(
          (each) =>
            each.form === 'memories' &&
            each.who === 'only sees the team' &&
            each.assignee === 'nobody',
        ),
      },
      corrupt: saying('shown', {
        sees: true,
        listed: true,
        reachedAs: null,
        isTold: true,
        instead: false,
        can: [],
        acting: 'must join',
        unread: true,
      }),
    },
  ],
});
