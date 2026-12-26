// Ada, an admin, has invited Zoe as a member onto a team. What becomes of it, whatever happens next and in whatever order.
//
//   Leon suspends Ada, she opens the newest link    // → refused: its sender is no longer an admin
//   Ada resends the last invite, she opens the first link    // → nothing there: only the newest link works
//   she opens the newest link, she is taken into the workspace, Leon suspends her    // → a suspended member, but on the team she accepted
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences, upToFourSteps } from './histories';
import {
  endOf,
  INVITED,
  Invitations,
  mustBecome,
  type Step,
  STEPS,
} from './workspace-invitations';

// She took up the invite, and has been in the workspace for two weeks.
const LONG_IN: readonly Step[] = [
  'she opens the newest link',
  'she is taken into the workspace',
  'she is taken onto the team',
  'two weeks pass',
];

oracleProperty({
  id: 'workspace-invites',
  law: {
    statement:
      'Somebody gets into a workspace only by the newest link of an invite that is open, not older than two weeks, and from somebody who is an admin at that moment. They get in once, with the role and team of that invite, and keep the role and the suspension they have if they are in already. There is never more than one open invite, somebody who is in or about to be in gets no other, and every new link comes with one email. She is about to be in for ten minutes after she accepted; that boundary is in the unit test of the invite, not here.',
    authority:
      "accept-invite.handler.spec.ts: 'rejects an invite whose sender is no longer an admin, without saying why', 'rejects an invite that has been taken back', 'rejects an invite that has run out'. invite-to-workspace.handler.spec.ts: 'resends a pending invite, with the settings requested now, rather than creating a second'. invite-memberships.service.spec.ts: 'keeps the role somebody already has, whether higher or lower', 'changes nothing more when the acceptance is received twice'.",
    limits:
      'One address and up to four steps, or three once she has been in for two weeks. Of the sequences of four steps, only those in which each of the first three changes something in the model. So a step that wrongly changes something hidden, which shows only two or more steps later, can be missed. The steps here take no time, except the two weeks. Emails that cannot be sent, and links opened by another person, are in plain tests.',
  },
  owns: [
    'src/contexts/identity/domain/aggregates/workspace-invite.aggregate.ts#WorkspaceInvite.offer',
    'src/contexts/identity/domain/aggregates/workspace-invite.aggregate.ts#WorkspaceInvite.statusOf',
    'src/contexts/identity/domain/aggregates/workspace-invite.aggregate.ts#WorkspaceInvite.resend',
    'src/contexts/identity/domain/aggregates/workspace-invite.aggregate.ts#WorkspaceInvite.acceptBySomeone',
    'src/contexts/identity/domain/aggregates/workspace-invite.aggregate.ts#WorkspaceInvite.revoke',
    'src/contexts/identity/application/commands/handlers/accept-invite.handler.ts#AcceptInviteHandler.execute',
    'src/contexts/identity/application/commands/handlers/resend-invite.handler.ts#ResendInviteHandler.execute',
    'src/contexts/identity/application/commands/handlers/revoke-invite.handler.ts#RevokeInviteHandler.execute',
    'src/contexts/identity/application/services/invite-memberships.service.ts#InviteMemberships.joinWorkspace',
    'src/contexts/identity/application/services/invite-memberships.service.ts#InviteMemberships.joinTeams',
    'src/contexts/identity/domain/aggregates/workspace.aggregate.ts#Workspace.join',
    'src/contexts/identity/domain/aggregates/team.aggregate.ts#Team.join',
  ],
  histories: [
    ...upToFourSteps(STEPS, INVITED, (now, step) => mustBecome(now, step).next),
    ...sequences(STEPS, 3).map((steps) => [...LONG_IN, ...steps]),
  ],
  label: (steps) => steps.join(', ') || 'nothing happens',
  resolve: (steps: readonly Step[]) => steps,
  model: (steps) => {
    const answers: string[] = [];
    let now = INVITED;

    for (const step of steps) {
      const { answer, next } = mustBecome(now, step);

      answers.push(answer);
      now = next;
    }

    return { answers, end: endOf(now) };
  },
  driver: noting(async (steps, observe) => {
    const invitations = await Invitations.begun();
    const answers: string[] = [];

    for (const step of steps) {
      answers.push(await invitations.take(step));
    }

    observe('answers', answers);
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
      'she is in only by an invite that counted',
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
      law: 'she is in only by an invite that counted',
      history: { enumerated: 0 },
      corrupt: saying('end', null),
    },
  ],
});
