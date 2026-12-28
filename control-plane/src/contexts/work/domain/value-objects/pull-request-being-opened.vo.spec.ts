import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { Branch } from '@work/domain/value-objects/branch.vo';
import { PullRequestBeingOpened } from '@work/domain/value-objects/pull-request-being-opened.vo';
import { expect, it } from 'vitest';

it('holds pushes for two minutes at most, in case its end was never written', () => {
  const since = new Date('2026-12-28T09:00:00.000Z');
  const opening = PullRequestBeingOpened.begun({
    workspaceId: WorkspaceId.of('ws_1'),
    repository: Repository.of('acme/api'),
    branch: Branch.of('fix/queue'),
    since,
  });

  expect(opening.holdsPushesAt(since)).toBe(true);
  expect(opening.holdsPushesAt(new Date(since.getTime() + 119_999))).toBe(true);
  expect(opening.holdsPushesAt(new Date(since.getTime() + 120_000))).toBe(
    false,
  );
});
