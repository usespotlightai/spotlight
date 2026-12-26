import type {
  UserEmailMailPort,
  VerificationToSend,
} from '@identity/application/ports/user-email-mail.port';
import { escaped } from '@identity/infrastructure/mail/mail.format';
import { mailLayout } from '@identity/infrastructure/mail/mail.layout';
import type { MailTransport } from '@identity/infrastructure/mail/mail.transport';
import { publicUrlOf } from '@platform/config/env';
import type { Env } from '@platform/config/env.schema';

const SUBJECT = 'Verify your email for Spotlight';

export class UserEmailVerificationByMail implements UserEmailMailPort {
  constructor(
    private readonly mail: MailTransport,
    private readonly env: Env,
  ) {}

  linkTo(token: string): string {
    return `${publicUrlOf(this.env)}/verify-email/${token}`;
  }

  async send(verification: VerificationToSend): Promise<void> {
    const link = this.linkTo(verification.token);

    await this.mail.deliver({
      to: verification.to,
      subject: SUBJECT,
      text: [
        `The Spotlight account ${verification.signInEmail} added this email address.`,
        'Verify this address so Spotlight can match your account across connected services.',
        '',
        'Verify email:',
        link,
        '',
        'This link expires in 24 hours.',
        'If you didn’t add this address, ignore this email.',
      ].join('\n'),
      html: this.body(verification, link),
    });
  }

  private body(verification: VerificationToSend, link: string): string {
    return mailLayout({
      appUrl: publicUrlOf(this.env),
      heading: 'Verify your email',
      lead: `The Spotlight account ${escaped(verification.signInEmail)} added this email address.`,
      detail:
        'Verify this address so Spotlight can match your account across connected services.',
      action: { label: 'Verify email', href: link },
      footnote:
        'This link expires in 24 hours. If you didn’t add this address, ignore this email.',
    });
  }
}
