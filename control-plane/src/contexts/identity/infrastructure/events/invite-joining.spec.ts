import { WorkspaceInvite } from '@identity/domain/aggregates/workspace-invite.aggregate';
import { Workspace } from '@identity/domain/aggregates/workspace.aggregate';
import { EmailAddress } from '@identity/domain/value-objects/email-address.vo';
import { InviteId } from '@identity/domain/value-objects/invite-id.vo';
import { InviteSpec } from '@identity/domain/value-objects/invite-spec.vo';
import { WorkspaceName } from '@identity/domain/value-objects/workspace-name.vo';
import { WorkspaceRole } from '@identity/domain/value-objects/workspace-role.vo';
import { WorkspaceSlug } from '@identity/domain/value-objects/workspace-slug.vo';
import { DEFAULT_RETRY } from '@platform/events/event-delivery';
import { TokenHash } from '@shared-kernel/domain/value-objects/token-hash.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { expect, it } from 'vitest';

const ACCEPTED_AT = new Date('2026-09-12T09:00:00.000Z');

const lastTryAt = (): Date => {
  let at = ACCEPTED_AT;

  for (let attempts = 1; attempts < DEFAULT_RETRY.maxAttempts; attempts += 1) {
    at = DEFAULT_RETRY.nextAttemptAt(attempts, at) ?? at;
  }

  return at;
};

it('sends no second invite while Spotlight still tries to take somebody into the workspace', () => {
  const leon = UserId.of('leon');
  const id = WorkspaceId.of('ws_1');
  const email = EmailAddress.of('ada@example.com');
  const spec = InviteSpec.of(WorkspaceRole.member, []);
  const tokenHash = TokenHash.of('a'.repeat(64));

  const offer = WorkspaceInvite.offer(
    WorkspaceInvite.rehydrate({
      id: InviteId.of('invite_1'),
      workspaceId: id,
      email,
      spec,
      tokenHash,
      invitedBy: leon,
      invitedAt: ACCEPTED_AT,
      expiresAt: new Date('2026-09-26T09:00:00.000Z'),
      stage: { kind: 'accepted', at: ACCEPTED_AT, by: UserId.of('ada') },
      version: 1,
    }),
    {
      id: InviteId.of('invite_2'),
      workspace: Workspace.rehydrate({
        id,
        name: WorkspaceName.of('Acme'),
        slug: WorkspaceSlug.of('acme'),
        members: [
          { userId: leon, role: WorkspaceRole.owner, suspendedAt: null },
        ],
        version: 0,
      }),
      email,
      holder: null,
      spec,
      tokenHash,
      invitedBy: leon,
      now: lastTryAt(),
    },
  );

  expect(offer.outcome).toBe('already-a-member');
});
