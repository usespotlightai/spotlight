import type { PullRequestPort } from '@github/application/ports/pull-request.port';
import { FixChanges } from '@maintenance/infrastructure/acl/fix-changes.adapter';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

describe('FixChanges', () => {
  it.each([true, false])(
    'hands on the files of a pull request, and whether they are all: %s',
    async (complete) => {
      const changes = new FixChanges(
        partial<PullRequestPort>({
          changedIn: async () => ({ paths: ['main.tf'], complete }),
        }),
      );

      expect(
        await changes.changedIn(
          WorkspaceId.of('ws_1'),
          'https://github.com/acme/infra/pull/1',
        ),
      ).toEqual({
        files: [{ repository: 'acme/infra', path: 'main.tf' }],
        complete,
      });
    },
  );
});
