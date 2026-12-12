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
  'm2...h0': ['CHANGELOG.md', 'api/src/a.ts'],
  'm0...m3': ['CHANGELOG.md', 'api/src/b.ts'],
  'm2...m3': ['api/src/b.ts'],
};

// The commit each head was built on: h0 started from m0 and was pushed after main took m1 and m2.
const BUILT_ON: Readonly<Record<string, string>> = { h1: 'm1', h0: 'm0' };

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
      mergeBase: BUILT_ON[head] ?? null,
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
        null,
      ),
    ).toEqual([
      {
        head: 'h1',
        changed: ['CHANGELOG.md', 'api/src/a.ts'],
        baseChangedSince: ['CHANGELOG.md'],
        baseChangedSinceStart: null,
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
      }).onBase(WORKSPACE, PULL_REQUEST, ['h1'], at(5), null),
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
        null,
      ),
    ).toMatchObject([{ head: 'h1', baseChangedSince: [] }]);
    expect(asked).toEqual(['m1...h1']);
  });

  it('reads the base’s work from the commit a head was built on, when the base moved while its run went on (R11-P3-18)', async () => {
    const asked: string[] = [];
    const known = activity(asked);

    expect(
      await new BranchPushes(mergeability, {
        ...known,
        pushesTo: async (workspace, repository, branch, before) =>
          branch === 'main'
            ? known.pushesTo(workspace, repository, branch, before)
            : [{ id: 40, after: 'h0', at: at(4) }],
      }).onBase(WORKSPACE, PULL_REQUEST, ['h0'], at(10), at(0)),
    ).toEqual([
      {
        head: 'h0',
        changed: ['CHANGELOG.md', 'api/src/a.ts'],
        baseChangedSince: ['CHANGELOG.md', 'api/src/b.ts'],
        baseChangedSinceStart: null,
      },
    ]);
    expect(asked).toEqual(['m2...h0', 'm0...m3']);
  });

  it('also reads the base’s work from the base’s tip when the run started, when that is later than the commit its head was built on (DDD audit)', async () => {
    const asked: string[] = [];
    const known = activity(asked);

    expect(
      await new BranchPushes(mergeability, {
        ...known,
        pushesTo: async (workspace, repository, branch, before) =>
          branch === 'main'
            ? known.pushesTo(workspace, repository, branch, before)
            : [{ id: 40, after: 'h0', at: at(4) }],
      }).onBase(WORKSPACE, PULL_REQUEST, ['h0'], at(10), at(3)),
    ).toEqual([
      {
        head: 'h0',
        changed: ['CHANGELOG.md', 'api/src/a.ts'],
        baseChangedSince: ['CHANGELOG.md', 'api/src/b.ts'],
        baseChangedSinceStart: ['api/src/b.ts'],
      },
    ]);
    expect(asked).toEqual(['m2...h0', 'm0...m3', 'm2...m3']);
  });

  it('reads the send-back the same after a later force-push and merge, however late the run’s start reads (R11-P3-30)', async () => {
    const asked: string[] = [];
    const known = activity(asked);

    expect(
      await new BranchPushes(mergeability, {
        ...known,
        pushesTo: async (workspace, repository, branch, before) =>
          branch === 'main'
            ? known.pushesTo(workspace, repository, branch, before)
            : [
                { id: 60, after: 'forced', at: at(10) },
                { id: 20, after: 'h1', at: at(2) },
              ],
      }).onBase(
        WORKSPACE,
        PULL_REQUEST,
        ['h1'],
        at(5),
        new Date(Date.UTC(2027, 0, 10)),
      ),
    ).toEqual([
      {
        head: 'h1',
        changed: ['CHANGELOG.md', 'api/src/a.ts'],
        baseChangedSince: ['CHANGELOG.md'],
        baseChangedSinceStart: null,
      },
    ]);
  });

  it('says it does not know when GitHub names no branch or base for the pull request (R11-P3-30)', async () => {
    expect(
      await new BranchPushes(
        {
          mergeabilityOf: async () => ({
            state: 'merged' as const,
            mergeable: null,
            branch: null,
            base: 'main',
          }),
        },
        activity([]),
      ).onBase(WORKSPACE, PULL_REQUEST, ['h1'], at(5), null),
    ).toBeNull();
  });
});
