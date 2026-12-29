import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { LONGEST_OPENING_MS } from '@work/domain/services/longest-opening';
import { Branch } from '@work/domain/value-objects/branch.vo';
import { PullRequestBeingOpened } from '@work/domain/value-objects/pull-request-being-opened.vo';
import { expect, it } from 'vitest';

it('holds pushes for five minutes at most, longer than an opening takes unless GitHub is failing', () => {
  const since = new Date('2026-12-28T09:00:00.000Z');
  const opening = PullRequestBeingOpened.begun({
    id: 'opening_1',
    workspaceId: WorkspaceId.of('ws_1'),
    repository: Repository.of('acme/api'),
    branch: Branch.of('fix/queue'),
    since,
  });
  const after = (ms: number) => new Date(since.getTime() + ms);

  expect(opening.holdsPushesAt(since)).toBe(true);
  expect(opening.holdsPushesAt(after(LONGEST_OPENING_MS))).toBe(true);
  expect(opening.holdsPushesAt(after(299_999))).toBe(true);
  expect(opening.holdsPushesAt(after(300_000))).toBe(false);
});
