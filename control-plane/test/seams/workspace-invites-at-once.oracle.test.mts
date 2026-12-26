// Two requests about one invite at the same moment: the second is answered in full after the first has read the invite and before it writes.
//
//   Leon invites her again, while she opens the newest link    // → she is in already, and gets no second invite
//   she opens the newest link, while Leon revokes it    // → she stays out
//   she opens the newest link, while Leon suspends Ada, who sent it    // → she stays out
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';
import {
  endOf,
  type Expected,
  INVITED,
  Invitations,
  mustBecome,
  type Step,
  STEPS,
  type Taken,
} from './workspace-invitations';

const READS_THE_INVITE = [
  'Leon invites her as an admin, onto no team',
  'Ada resends the last invite',
  'Leon revokes the last invite',
  'she opens the newest link',
] as const satisfies readonly Step[];

const MEANWHILE = [
  ...READS_THE_INVITE,
  'Leon suspends Ada',
  'she is taken into the workspace',
] as const satisfies readonly Step[];

interface History {
  readonly before: readonly Step[];
  readonly step: (typeof READS_THE_INVITE)[number];
  readonly meanwhile: (typeof MEANWHILE)[number];
}

const isSame = (one: unknown, other: unknown): boolean =>
  JSON.stringify(one) === JSON.stringify(other);

const both = (
  now: Expected,
  { step, meanwhile }: History,
): { readonly first: Taken; readonly other: Taken } => {
  const other = mustBecome(now, meanwhile);
  const alone = mustBecome(now, step);
  // Ada asked while she had access, so she is answered, but her invite counts only while she has it.
  const asked = mustBecome(
    { ...other.next, adaHasAccess: now.adaHasAccess },
    step,
    now.links,
  );
  const isInviteRead =
    step !== 'Ada resends the last invite' || now.adaHasAccess;

  if (!isInviteRead) {
    return { first: alone, other: { answer: 'not reached', next: now } };
  }

  if (step === 'Leon invites her as an admin, onto no team') {
    return { first: mustBecome(other.next, step), other };
  }

  if (isSame(alone.next, now)) {
    return { first: { answer: alone.answer, next: other.next }, other };
  }

  if (!isSame(other.next.invites, now.invites)) {
    return {
      first: { answer: 'changed meanwhile', next: other.next },
      other,
    };
  }

  return {
    first:
      step === 'she opens the newest link'
        ? mustBecome(other.next, step, now.links)
        : {
            answer: asked.answer,
            next: { ...asked.next, adaHasAccess: other.next.adaHasAccess },
          },
    other,
  };
};

oracleProperty({
  id: 'workspace-invites-at-once',
  law: {
    statement:
      'Two requests about one invite at the same moment end as if one came after the other, or the later one is refused and nothing of it stays. A link that is revoked, replaced or loses its sender meanwhile lets nobody in, and somebody who gets in meanwhile gets no other invite.',
    authority:
      "accept-invite.handler.spec.ts: 'fails with a conflict where the invite was revoked while it was being accepted'. invite-to-workspace.handler.spec.ts: 'resends from what the invite became, where another send wrote first'. The controller of invites: 'Spotlight reports an address that is already in the workspace and sends it nothing.'",
    limits:
      'One address, up to two steps before, and one request that falls between the read and the write of another. The lock on the workspace while an invite is accepted is taken for granted: what comes meanwhile is over before it. An acceptance that is carried out only two weeks later, just while she is invited again, is left out: that second invite is sent, and gives her nothing new.',
  },
  owns: [
    'src/contexts/identity/application/commands/handlers/invite-to-workspace.handler.ts#InviteToWorkspaceHandler.execute',
    'src/contexts/identity/application/commands/handlers/accept-invite.handler.ts#AcceptInviteHandler.execute',
    'src/contexts/identity/application/commands/handlers/resend-invite.handler.ts#ResendInviteHandler.execute',
    'src/contexts/identity/application/commands/handlers/revoke-invite.handler.ts#RevokeInviteHandler.execute',
    'src/contexts/identity/domain/aggregates/workspace-invite.aggregate.ts#WorkspaceInvite.offer',
  ],
  histories: sequences(STEPS, 2).flatMap((before) =>
    READS_THE_INVITE.flatMap((step) =>
      MEANWHILE.filter(
        (meanwhile) =>
          meanwhile !== 'she is taken into the workspace' ||
          !before.includes('two weeks pass'),
      ).map((meanwhile): History => ({ before, step, meanwhile })),
    ),
  ),
  label: ({ before, step, meanwhile }) =>
    [...before, `${step}, while ${meanwhile}`].join(', '),
  resolve: (history: History) => history,
  model: (history) => {
    const now = history.before.reduce(
      (so, step) => mustBecome(so, step).next,
      INVITED,
    );
    const { first, other } = both(now, history);

    return { answers: [first.answer, other.answer], end: endOf(first.next) };
  },
  driver: noting(async ({ before, step, meanwhile }, observe) => {
    const invitations = await Invitations.begun();
    let other = 'not reached';

    for (const each of before) {
      await invitations.take(each);
    }

    invitations.memory.afterInviteRead = async () => {
      other = await invitations.take(meanwhile);
    };

    const answer = await invitations.take(step);

    observe('answers', [answer, other]);
    observe('end', await invitations.end());
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'answers',
      'each is told what became of it',
      seen(observations, 'answers'),
      expected.answers,
    ) ??
    differs(
      'end',
      'as if one came after the other',
      seen(observations, 'end'),
      expected.end,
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
      name: 'nobody is told',
      law: 'each is told what became of it',
      history: { enumerated: 0 },
      corrupt: saying('answers', null),
    },
    {
      name: 'nothing became of it',
      law: 'as if one came after the other',
      history: { enumerated: 0 },
      corrupt: saying('end', null),
    },
  ],
});
