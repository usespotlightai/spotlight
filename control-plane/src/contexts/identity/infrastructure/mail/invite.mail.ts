import type {
  InviteMailPort,
  InviteToSend,
} from '@identity/application/ports/invite-mail.port';
import { INVITE_LASTS_FOR_DAYS } from '@identity/domain/aggregates/workspace-invite.aggregate';
import { escaped } from '@identity/infrastructure/mail/mail.format';
import { mailLayout } from '@identity/infrastructure/mail/mail.layout';
import type { MailTransport } from '@identity/infrastructure/mail/mail.transport';
import { publicUrlOf } from '@platform/config/env';
import type { Env } from '@platform/config/env.schema';

const listed = (names: readonly string[]): string =>
  names.length <= 1
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

const LASTS = `This link is just for you and expires in ${INVITE_LASTS_FOR_DAYS} days.`;

const onTeams = (names: readonly string[]): string => {
  if (names.length === 0) {
    return '';
  }

  return ` You’ll join the ${listed(names)} ${names.length === 1 ? 'team' : 'teams'}.`;
};

export class InviteByMail implements InviteMailPort {
  constructor(
    private readonly mail: MailTransport,
    private readonly env: Env,
  ) {}

  linkTo(token: string): string {
    return `${publicUrlOf(this.env)}/invites/${token}`;
  }

  async send(invite: InviteToSend): Promise<void> {
    const link = this.linkTo(invite.token);
    const subject = `${invite.invitedBy} invited you to join ${invite.workspaceName} on Spotlight`;

    await this.mail.deliver({
      to: invite.to,
      subject,
      text: [
        `${subject}.${onTeams(invite.teamNames)}`,
        '',
        'Accept invitation:',
        link,
        '',
        LASTS,
        'If you weren’t expecting this invitation, you can ignore this email.',
      ].join('\n'),
      html: this.body(invite, link),
    });
  }

  private body(invite: InviteToSend, link: string): string {
    return mailLayout({
      appUrl: publicUrlOf(this.env),
      heading: `Join ${escaped(invite.workspaceName)} on Spotlight`,
      lead: `${escaped(invite.invitedBy)} invited you to join ${escaped(invite.workspaceName)} on Spotlight.${escaped(onTeams(invite.teamNames))}`,
      detail: 'Your team uses Spotlight to work with coding agents.',
      action: { label: 'Accept invitation', href: link },
      footnote: `${LASTS} If you weren’t expecting this invitation, you can ignore this email.`,
    });
  }
}
