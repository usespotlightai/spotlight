import type {
  InvitePreview,
  InviteReaderPort,
} from '@identity/application/ports/invite-reader.port';
import { ReadInviteHandler } from '@identity/application/queries/handlers/read-invite.handler';
import { ReadInviteQuery } from '@identity/application/queries/read-invite.query';
import { EmailAddress } from '@identity/domain/value-objects/email-address.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TokenIssuer } from '@shared-kernel/application/ports/token-issuer.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it } from 'vitest';

const SEEN = {
  workspaceName: 'Acme',
  invitedBy: 'Leon Liang',
  role: 'member',
  teamNames: ['Platform'],
  status: 'pending',
} as const;

const reading = (
  viewerEmail: string | null,
  found: InvitePreview | null = {
    ...SEEN,
    email: EmailAddress.of('ada@example.com'),
  },
) =>
  new ReadInviteHandler(
    partial<InviteReaderPort>({ withToken: async () => found }),
    partial<TokenIssuer>({ hash: () => 'a'.repeat(64) }),
    partial<ClockPort>({ now: () => new Date('2026-09-13T09:00:00.000Z') }),
  ).execute(new ReadInviteQuery('tok', viewerEmail));

describe('ReadInviteHandler', () => {
  it('shows somebody signed out the invite without the invited address', async () => {
    expect(await reading(null)).toEqual({ ...SEEN, viewerIsInvitee: null });
  });

  it('says it is for the person invited, in whatever case they write the address', async () => {
    expect(await reading('Ada@Example.COM')).toEqual({
      ...SEEN,
      viewerIsInvitee: true,
    });
  });

  it('says it is not for anybody else, without the invited address', async () => {
    expect(await reading('grace@example.com')).toEqual({
      ...SEEN,
      viewerIsInvitee: false,
    });
  });

  it('is nothing to a link that points to no invite', async () => {
    expect(await reading(null, null)).toBeNull();
  });
});
