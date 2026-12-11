import { SECRETS_EVENT_MAPPERS } from '@secrets/application/integration-events/secrets.event-mappers';
import type { SecretUpdated } from '@secrets/domain/events/secret-updated.event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

describe('SECRETS_EVENT_MAPPERS', () => {
  it('publishes each change to a workspace secret by its name, so a harness held for its key can try again (R11-P3-14)', () => {
    const changed = SECRETS_EVENT_MAPPERS.map((each) => ({
      from: each.from,
      published: each.map(
        partial<SecretUpdated>({
          kind: 'secret.updated',
          workspaceId: WorkspaceId.of('ws_1'),
          secretName: SecretName.of('CLAUDE_CODE_OAUTH_TOKEN'),
        }),
        new Date('2026-12-11T09:00:00.000Z'),
      ),
    }));

    expect(changed).toEqual(
      ['created', 'updated', 'deleted'].map((action) => ({
        from: `secret.${action}`,
        published: {
          kind: 'secrets.secret-changed.v1',
          workspaceId: 'ws_1',
          name: 'CLAUDE_CODE_OAUTH_TOKEN',
          action,
        },
      })),
    );
  });
});
