import type { BranchActivityPort } from '@github/application/ports/branch-activity.port';
import { BranchPushes } from '@github/application/services/branch-pushes.service';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');

const PULL_REQUEST = PullRequestUrl.of('https://github.com/acme/api/pull/7');

const at = (minute: number) => new Date(Date.UTC(2026, 11, 10, 10, minute));

const mergeability = {
  mergeabilityOf: async () => ({
    state: 'open' as const,
    mergeable: false,
    branch: 'feat/team-filter',
    base: 'main',
  }),
};

const FILES: Readonly<Record<string, readonly string[]>> = {
  'm1...h1': ['CHANGELOG.md', 'api/src/a.ts'],
  'm1...m2': ['CHANGELOG.md'],
};

// The branch took h1 after main's m1; main took m2 at minute 3 and m3 at minute 9.
const activity = (asked: string[]): BranchActivityPort => ({
  pushesTo: async (_workspace, _repository, branch) =>
    branch === 'main'
      ? [
          { id: 50, after: 'm3', at: at(9) },
          { id: 30, after: 'm2', at: at(3) },
          { id: 10, after: 'm1', at: at(1) },
        ]
      : [{ id: 20, after: 'h1', at: at(2) }],
  compared: async (_workspace, _repository, base, head) => {
    asked.push(`${base}...${head}`);

    return {
      headHoldsBase: head === 'h1',
      changed: FILES[`${base}...${head}`] ?? [],
    };
  },
});

describe('BranchPushes', () => {
  it('reads what the base changed after a head held it, up to the send-back', async () => {
    const asked: string[] = [];

    expect(
      await new BranchPushes(mergeability, activity(asked)).onBase(
        WORKSPACE,
        PULL_REQUEST,
        ['h1'],
        at(5),
      ),
    ).toEqual([
      {
        head: 'h1',
        heldBase: true,
        changed: ['CHANGELOG.md', 'api/src/a.ts'],
        baseChangedSince: ['CHANGELOG.md'],
      },
    ]);
    expect(asked).toEqual(['m1...h1', 'm1...m2']);
  });

  it('says it does not know when GitHub’s activity of the base does not reach the branch’s pushes (R11-P3-13)', async () => {
    const asked: string[] = [];
    const known = activity(asked);

    expect(
      await new BranchPushes(mergeability, {
        ...known,
        pushesTo: async (workspace, repository, branch, before) =>
          branch === 'main'
            ? null
            : known.pushesTo(workspace, repository, branch, before),
      }).onBase(WORKSPACE, PULL_REQUEST, ['h1'], at(5)),
    ).toBeNull();
    expect(asked).toEqual([]);
  });

  it('compares nothing more when the base took nothing before the send-back', async () => {
    const asked: string[] = [];

    expect(
      await new BranchPushes(mergeability, activity(asked)).onBase(
        WORKSPACE,
        PULL_REQUEST,
        ['h1'],
        at(2),
      ),
    ).toMatchObject([{ head: 'h1', baseChangedSince: [] }]);
    expect(asked).toEqual(['m1...h1']);
  });
});
