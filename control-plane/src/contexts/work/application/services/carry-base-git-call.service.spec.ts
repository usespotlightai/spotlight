import { GitHubUnansweredError } from '@github/application/errors/github-unanswered.error';
import type {
  GitCall,
  RepositoryGitPort,
} from '@github/application/ports/repository-git.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { GitCallDto } from '@work/application/dto/git-call.dto';
import type {
  BaseBuildFetch,
  BaseBuildFetchesPort,
} from '@work/application/ports/base-build-fetches.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import { CarryBaseGitCall } from '@work/application/services/carry-base-git-call.service';
import {
  deliveryLineOf,
  repositoryOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import { describe, expect, it, vi } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');

let next = 0;

const LINE = deliveryLineOf({
  workspaceId: WORKSPACE,
  teamId: TeamId.of('team_1'),
  newId: () => `id_${(next += 1)}`,
  repositories: [
    repositoryOf(Repository.of('acme/widgets')),
    repositoryOf(Repository.of('acme/gizmos')),
  ],
});

const CREDENTIAL = { bearer: 'pool-token', trust: undefined };

const ADVERTISE: GitCallDto = {
  method: 'GET',
  path: '/info/refs',
  search: '?service=git-upload-pack',
  headers: {},
  body: null,
};

const carrying = (
  build: BaseBuildFetch = {
    kind: 'fetching',
    workspaceId: WORKSPACE,
    lineId: LINE.id,
    repositories: [Repository.of('acme/widgets')],
  },
  connected = true,
  line = LINE,
  unanswered = false,
) => {
  const calls: { repository: string; call: GitCall }[] = [];
  const git = partial<RepositoryGitPort>({
    call: vi.fn(async (_workspace, repository: Repository, call: GitCall) => {
      calls.push({ repository: repository.value, call });

      if (unanswered) {
        throw new GitHubUnansweredError(
          'GET /info/refs',
          new Error('getaddrinfo EAI_AGAIN github.com'),
        );
      }

      return { status: 200, headers: { 'x-git': 'yes' }, body: null };
    }),
  });
  const service = new CarryBaseGitCall(
    partial<BaseBuildFetchesPort>({ fetching: vi.fn(async () => build) }),
    partial<LineMapsPort>({
      find: vi.fn(async (id: LineId) => (id.equals(line.id) ? line : null)),
    }),
    { isConnected: vi.fn(async () => connected) },
    git,
  );

  return { service, calls };
};

describe('CarryBaseGitCall', () => {
  it('carries a fetch of a repository of the line that the build checks out', async () => {
    const { service, calls } = carrying();

    await expect(
      service.carry(
        CREDENTIAL,
        'sandbox_b',
        'widgets',
        'git-upload-pack',
        ADVERTISE,
      ),
    ).resolves.toEqual({
      outcome: 'answered',
      answer: { status: 200, headers: { 'x-git': 'yes' }, body: null },
    });
    expect(calls).toEqual([{ repository: 'acme/widgets', call: ADVERTISE }]);
  });

  it('tells git in plain text that Spotlight could not reach GitHub when GitHub sent no answer (R11-P1-94)', async () => {
    const { service } = carrying(undefined, true, LINE, true);

    const carried = await service.carry(
      CREDENTIAL,
      'sandbox_b',
      'widgets',
      'git-upload-pack',
      ADVERTISE,
    );

    expect(carried).toMatchObject({
      outcome: 'answered',
      answer: {
        status: 502,
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      },
    });
    let text = '';
    for await (const chunk of carried.outcome === 'answered'
      ? (carried.answer.body ?? [])
      : []) {
      text += new TextDecoder().decode(chunk);
    }
    expect(text).toBe('Spotlight could not reach GitHub.\n');
  });

  it('carries no push', async () => {
    const { service, calls } = carrying();

    await expect(
      service.carry(CREDENTIAL, 'sandbox_b', 'widgets', 'git-receive-pack', {
        ...ADVERTISE,
        search: '?service=git-receive-pack',
      }),
    ).resolves.toEqual({ outcome: 'unknown' });
    expect(calls).toEqual([]);
  });

  it('carries nothing for a repository the line does not have', async () => {
    const { service, calls } = carrying();

    await expect(
      service.carry(
        CREDENTIAL,
        'sandbox_b',
        'gadgets',
        'git-upload-pack',
        ADVERTISE,
      ),
    ).resolves.toEqual({ outcome: 'unknown' });
    expect(calls).toEqual([]);
  });

  it('carries nothing for a repository the line gained after the build was ordered', async () => {
    const { service, calls } = carrying();

    await expect(
      service.carry(
        CREDENTIAL,
        'sandbox_b',
        'gizmos',
        'git-upload-pack',
        ADVERTISE,
      ),
    ).resolves.toEqual({ outcome: 'unknown' });
    expect(calls).toEqual([]);
  });

  it('carries nothing when the line swapped the ordered repository for another of the same name', async () => {
    const swapped = deliveryLineOf({
      workspaceId: WORKSPACE,
      teamId: TeamId.of('team_1'),
      newId: () => `id_${(next += 1)}`,
      repositories: [repositoryOf(Repository.of('evil/widgets'))],
    });
    const { service, calls } = carrying(
      {
        kind: 'fetching',
        workspaceId: WORKSPACE,
        lineId: swapped.id,
        repositories: [Repository.of('acme/widgets')],
      },
      true,
      swapped,
    );

    await expect(
      service.carry(
        CREDENTIAL,
        'sandbox_b',
        'widgets',
        'git-upload-pack',
        ADVERTISE,
      ),
    ).resolves.toEqual({ outcome: 'unknown' });
    expect(calls).toEqual([]);
  });

  it('carries nothing for a build it may not fetch for, a wrong credential, or a workspace with no connection', async () => {
    const carry = (each: ReturnType<typeof carrying>) =>
      each.service.carry(
        CREDENTIAL,
        'sandbox_b',
        'widgets',
        'git-upload-pack',
        ADVERTISE,
      );

    await expect(carry(carrying({ kind: 'unknown' }))).resolves.toEqual({
      outcome: 'unknown',
    });
    await expect(carry(carrying({ kind: 'unauthorized' }))).resolves.toEqual({
      outcome: 'unauthorized',
    });
    await expect(
      carry(
        carrying(
          {
            kind: 'fetching',
            workspaceId: WorkspaceId.of('ws_2'),
            lineId: LINE.id,
            repositories: [Repository.of('acme/widgets')],
          },
          true,
        ),
      ),
    ).resolves.toEqual({ outcome: 'unknown' });
    await expect(carry(carrying(undefined, false))).resolves.toEqual({
      outcome: 'unknown',
    });
  });
});
