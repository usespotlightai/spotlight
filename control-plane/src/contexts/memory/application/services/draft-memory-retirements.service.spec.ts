import { createHash } from 'node:crypto';

import type {
  DraftedPullRequest,
  MemoryPullRequestsPort,
} from '@memory/application/ports/memory-pull-requests.port';
import { DraftMemoryRetirements } from '@memory/application/services/draft-memory-retirements.service';
import { MemoryRetirement } from '@memory/domain/aggregates/memory-retirement.aggregate';
import { MemorySet } from '@memory/domain/aggregates/memory-set.aggregate';
import type { MemoryRetirementRepository } from '@memory/domain/repositories/memory-retirement.repository';
import type { MemorySetRepository } from '@memory/domain/repositories/memory-set.repository';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryFile } from '@memory/domain/value-objects/memory-file.vo';
import { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import { MemoryRetirementId } from '@memory/domain/value-objects/memory-retirement-id.vo';
import { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import { MemorySetSource } from '@memory/domain/value-objects/memory-set-source.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { telemetryInMemory } from '@shared-kernel/application/ports/telemetry.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const WORKSPACE = WorkspaceId.of('workspace_1');
const REVISION = MemoryRevisionId.of('revision_1');
const URL = 'https://github.com/acme/handbook/pull/4';
const EARLIER = 'https://github.com/acme/handbook/pull/3';
const QUIET = partial<LoggerPort>({
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  debug: () => undefined,
});

const setSaying = (text: string | null, revision = REVISION): MemorySet =>
  MemorySet.create({
    id: MemorySetId.of('set_1'),
    workspaceId: WORKSPACE,
    teamId: TeamId.of('team_1'),
    keys: { line: null, station: null },
    source: MemorySetSource.of({
      repository: 'acme/handbook',
      path: 'memory',
    }),
    writable: true,
    files:
      text === null
        ? []
        : [
            {
              name: MemoryName.of('queues'),
              file: MemoryFile.of({
                content: `${text}\n`,
                digest: createHash('sha256').update(`${text}\n`).digest('hex'),
                body: MemoryBody.of(text),
                repository: null,
                paths: [],
              }),
            },
          ],
    lines: [],
    revisions: () => revision,
    at: new Date('2026-12-01T00:00:00Z'),
    by: ChangeActor.spotlight(WORKSPACE),
  });

const STANDING = setSaying('Queues drain.');

const retirementOf = () =>
  MemoryRetirement.propose({
    id: MemoryRetirementId.of('retirement_1'),
    set: STANDING,
    revisionId: REVISION,
    reason: 'It kept not helping.',
    at: new Date('2026-12-01T00:00:00Z'),
    latest: null,
  });

const drafting = (
  outcome: DraftedPullRequest,
  sets: {
    now: MemorySet | null;
    readonly afterDrafting?: MemorySet | null;
  } = {
    now: STANDING,
  },
  /** The pull request an earlier try opened, whose record was lost. */
  earlier: {
    readonly state: 'open' | 'merged' | 'closed';
    readonly pushedTo?: boolean;
  } | null = null,
) => {
  const drafted: string[] = [];
  const asked: unknown[] = [];
  const closed: string[] = [];
  let now = new Date('2026-12-10T09:00:00Z');
  let stored = retirementOf();
  const service = new DraftMemoryRetirements(
    partial<MemoryRetirementRepository>({
      nextDueJob: async (at) => (stored.job?.isDue(at) ? stored : null),
      withId: async () => stored,
      save: async (retirement) => {
        stored = retirement;
      },
    }),
    partial<MemorySetRepository>({ withId: async () => sets.now }),
    partial<MemoryPullRequestsPort>({
      draft: async ({ branch, files }) => {
        drafted.push(branch);
        asked.push(...files);
        sets.now =
          sets.afterDrafting === undefined ? sets.now : sets.afterDrafting;

        return outcome;
      },
      newestFrom: async (_workspace, _repository, branch) =>
        earlier && branch === 'spotlight/forget-retireme'
          ? { number: 3, url: EARLIER, state: earlier.state }
          : null,
      heldByAPerson: async (_workspace, _repository, _branch, mark) =>
        earlier?.pushedTo === true &&
        mark === 'Spotlight-Memory-Retirement: retirement_1',
      close: async (_workspace, repository, number) => {
        closed.push(`${repository.value} ${number}`);
      },
    }),
    { now: () => now, sleep: async () => undefined },
    { inTransaction: <T>(work: () => Promise<T>) => work() },
    QUIET,
    { report: () => undefined },
    telemetryInMemory(),
  );

  return {
    drafted,
    asked,
    closed,
    get stored() {
      return stored;
    },
    settle: async () => {
      for (let round = 0; round < 8; round += 1) {
        await service.processDue();
        await service.idle();
        now = new Date(now.getTime() + 60 * 60 * 1000);
      }
    },
  };
};

describe('drafting memory retirement pull requests', () => {
  it('records the pull request open from a branch a person pushed to, so its merge still settles the retirement', async () => {
    const run = drafting({
      kind: 'held',
      pullRequest: { number: 4, url: URL },
    });

    await run.settle();

    expect(run.stored.stage.kind).toBe('opened');
    expect(
      run.stored.pullRequestSettled({
        url: PullRequestUrl.of(URL),
        merged: true,
        set: STANDING,
        at: new Date(),
      }).stage.kind,
    ).toBe('merged');
  });

  it('settles with the pull request it finds merged before it recorded it', async () => {
    const run = drafting({
      kind: 'settled',
      number: 4,
      url: URL,
      merged: true,
      carried: ['memory/queues.md'],
    });

    await run.settle();

    expect(run.stored.stage.kind).toBe('merged');
    expect(run.stored.pullRequest?.number).toBe(4);
  });

  it('gives up on a branch a person pushed to with no pull request open from it', async () => {
    const run = drafting({ kind: 'held', pullRequest: null });

    await run.settle();

    expect(run.stored.stage.kind).toBe('closed');
    expect(run.stored.pullRequest).toBeNull();
  });

  describe('of a memory the team rewrote first', () => {
    const rewritten = (earlier: Parameters<typeof drafting>[2] = null) =>
      drafting(
        { kind: 'drafted', number: 4, url: URL },
        {
          now: setSaying(
            'Queues drain oldest first.',
            MemoryRevisionId.of('revision_2'),
          ),
        },
        earlier,
      );

    it('opens nothing', async () => {
      const run = rewritten();

      await run.settle();

      expect(run.drafted).toEqual([]);
      expect(run.closed).toEqual([]);
      expect(run.stored.stage.kind).toBe('closed');
      expect(run.stored.pullRequest).toBeNull();
    });

    it('closes what an earlier try opened and never recorded', async () => {
      const run = rewritten({ state: 'open' });

      await run.settle();

      expect(run.drafted).toEqual([]);
      expect(run.closed).toEqual(['acme/handbook 3']);
      expect(run.stored.stage.kind).toBe('closed');
      expect(run.stored.pullRequest).toBeNull();
    });

    it('leaves that open, and waits for the team to settle it, once a person pushed to it', async () => {
      const run = rewritten({ state: 'open', pushedTo: true });

      await run.settle();

      expect(run.closed).toEqual([]);
      expect(run.stored.stage.kind).toBe('opened');
      expect(run.stored.pullRequest?.url.value).toBe(EARLIER);
    });

    it.each(['merged', 'closed'] as const)(
      'settles as the team settled that one when it is %s',
      async (state) => {
        const run = rewritten({ state });

        await run.settle();

        expect(run.closed).toEqual([]);
        expect(run.stored.stage.kind).toBe(state);
        expect(run.stored.pullRequest?.url.value).toBe(EARLIER);
      },
    );
  });

  it('ends with no pull request when the team merged a change of the file that no apply brought in yet', async () => {
    const run = drafting({
      kind: 'changed',
      paths: ['memory/queues.md'],
      gone: [],
    });

    await run.settle();

    expect(run.asked).toEqual([
      { path: 'memory/queues.md', content: null, holding: 'Queues drain.\n' },
    ]);
    expect(run.stored.stage.kind).toBe('closed');
    expect(run.stored.pullRequest).toBeNull();
  });

  it.each([
    ['an apply removed the file', setSaying(null)],
    ['its memory set was deleted', null],
  ])(
    'leaves its pull request to the hourly check when %s while it was drafted',
    async (_, after) => {
      const run = drafting(
        { kind: 'drafted', number: 4, url: URL },
        { now: STANDING, afterDrafting: after },
      );

      await run.settle();

      expect(run.stored.stage.kind).toBe('opened');
      expect(run.stored.pullRequest?.number).toBe(4);
    },
  );
});
