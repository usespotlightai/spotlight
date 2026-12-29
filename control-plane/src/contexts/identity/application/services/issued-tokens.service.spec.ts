import { IssuedTokens } from '@identity/application/services/issued-tokens.service';
import type { WorkspaceToken } from '@identity/domain/aggregates/workspace-token.aggregate';
import type { WorkspaceTokenRepository } from '@identity/domain/repositories/workspace-token.repository';
import { WorkspaceTokenId } from '@identity/domain/value-objects/workspace-token-id.vo';
import {
  issuedBy,
  oidcTrustKeyed,
} from '@identity/testing/identity.resources.fake-spec';
import { entriesApart } from '@shared-kernel/application/services/entries-apart.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { expect, it } from 'vitest';

const NOW = new Date('2026-12-24T10:00:00.000Z');

it('expires the tokens of others when one cannot be read, and looks for others in its place', async () => {
  const unreadable = WorkspaceTokenId.of('token_0');
  const token = issuedBy(oidcTrustKeyed('deploys'));
  const saved: WorkspaceToken[] = [];
  const left: (readonly string[])[] = [];
  const { apart, logged } = entriesApart(() => NOW);
  const tokens = new IssuedTokens(
    partial<WorkspaceTokenRepository>({
      dueToExpireBy: async (_now, _limit, except) => {
        left.push(except);
        return [
          { id: unreadable, workspaceId: WorkspaceId.of('ws_0') },
          token,
        ].filter((each) => !except.includes(each.id.value));
      },
      find: async (id) => {
        if (id.equals(unreadable)) {
          throw new Error('unreadable');
        }
        return token;
      },
      save: async (each) => {
        saved.push(each);
      },
    }),
    { now: () => NOW, sleep: async () => {} },
    { inTransaction: (work) => work() },
    apart,
  );

  await tokens.expireDue();
  await tokens.expireDue();

  expect(saved.map((each) => each.id)).toEqual([token.id, token.id]);
  expect(left).toEqual([[], ['token_0']]);
  expect(logged).toMatchObject([{ entry: 'token_0', workspaceId: 'ws_0' }]);
});
