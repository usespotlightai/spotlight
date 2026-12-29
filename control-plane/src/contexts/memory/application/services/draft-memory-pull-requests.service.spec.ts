import { createHash } from 'node:crypto';

import { BranchTakenError } from '@github/application/errors/branch-taken.error';
import type { PullRequestPort } from '@github/application/ports/pull-request.port';
import type {
  RepositoryCommit,
  RepositoryContentsPort,
} from '@github/application/ports/repository-contents.port';
import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import type { LinesPort } from '@memory/application/ports/lines.port';
import type { RunLinksPort } from '@memory/application/ports/run-links.port';
import { DraftMemoryPullRequests } from '@memory/application/services/draft-memory-pull-requests.service';
import { MemoryDrafts } from '@memory/application/services/memory-drafts.service';
import { MemoryProposalSet } from '@memory/domain/aggregates/memory-proposal-set.aggregate';
import { MemorySet } from '@memory/domain/aggregates/memory-set.aggregate';
import { MemoryProposal } from '@memory/domain/entities/memory-proposal.entity';
import { MemoryInHeldPullRequestError } from '@memory/domain/exceptions/memory-in-held-pull-request.error';
import { MemoryProposalSetAlreadyOpenError } from '@memory/domain/exceptions/memory-proposal-set-already-open.error';
import { MemoryProposalSetVersionConflictError } from '@memory/domain/exceptions/memory-proposal-set-version-conflict.error';
import type { MemoryProposalSetRepository } from '@memory/domain/repositories/memory-proposal-set.repository';
import type { MemorySetRepository } from '@memory/domain/repositories/memory-set.repository';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryFile } from '@memory/domain/value-objects/memory-file.vo';
import { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import { MemoryProposalId } from '@memory/domain/value-objects/memory-proposal-id.vo';
import { MemoryProposalSetId } from '@memory/domain/value-objects/memory-proposal-set-id.vo';
import { MemoryProvenance } from '@memory/domain/value-objects/memory-provenance.vo';
import { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import { MemorySetSource } from '@memory/domain/value-objects/memory-set-source.vo';
import { MemoryPullRequests } from '@memory/infrastructure/acl/memory-pull-requests.adapter';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { telemetryInMemory } from '@shared-kernel/application/ports/telemetry.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const WORKSPACE = WorkspaceId.of('workspace_1');
const TEAM = TeamId.of('team_1');
const TASK = TaskId.of('task0001-aaaa');
const RUN = RunId.of('run_1');
const HANDBOOK = Repository.of('acme/handbook');
const API = Repository.of('acme/api');
const OTHER_TEAM = TeamId.of('team_2');
const QUIET = partial<LoggerPort>({
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  debug: () => undefined,
});

/** GitHub as far as memory pull requests see it: branches whose heads carry commit messages, and pull requests from them. */
const gitHub = () => {
  const commits = new Map<string, string>([['main_1', 'Initial']]);
  const trees = new Map<string, ReadonlyMap<string, string>>([
    ['main_1', new Map([['memory/queues.md', 'Queues drain.\n']])],
  ]);
  const branches = new Map<string, string>();
  const pulls: {
    number: number;
    repository: string;
    branch: string;
    state: 'open' | 'merged' | 'closed';
    title: string;
  }[] = [];
  const failing = {
    open: 0,
    close: 0,
    commit: 0,
    /** Repositories that refuse every commit, as an archived one does. */
    refusing: new Set<string>(),
  };
  /** Pull requests the code host reports open a little longer than they are, as a lagging read does. */
  const lagging = new Set<number>();
  const hooks: { opened: (number: number) => void } = {
    opened: () => undefined,
  };
  let next = 0;

  const urlOf = (pull: { repository: string; number: number }) =>
    PullRequestUrl.of(
      `https://github.com/${pull.repository}/pull/${pull.number}`,
    );
  const snapshotOf = (pull: (typeof pulls)[number]) =>
    partial<
      NonNullable<Awaited<ReturnType<PullRequestPort['newestFromBranch']>>>
    >({
      url: urlOf(pull),
      number: pull.number,
      branch: pull.branch,
      state: pull.state,
    });

  const contents = partial<RepositoryContentsPort>({
    headOf: async () => ({ commit: 'main_1', defaultBranch: 'main' }),
    headOfBranch: async (_workspace, repository, branch, mark) => {
      const head = branches.get(`${repository.value} ${branch}`);

      return head === undefined
        ? null
        : {
            commit: head,
            isMarked: (commits.get(head) ?? '')
              .trimEnd()
              .endsWith(`\n${mark.line}`),
          };
    },
    fileAt: async (_workspace, _repository, path, ref) => {
      const content = trees.get(ref ?? 'main_1')?.get(path);

      return content === undefined
        ? null
        : {
            content,
            blobSha: 'blob',
            commit: ref ?? 'main_1',
            defaultBranch: 'main',
          };
    },
    committed: async (_workspace, repository, commit: RepositoryCommit) => {
      if (failing.refusing.has(repository.value)) {
        throw new Error('Repository was archived so is read-only');
      }
      if (failing.commit > 0) {
        failing.commit -= 1;
        throw new Error('GitHub did not answer');
      }

      next += 1;
      const sha = `commit_${next}`;
      const key = `${repository.value} ${commit.branch}`;
      const head = branches.get(key);
      const message = (commits.get(head ?? '') ?? '').trimEnd();

      commits.set(sha, `${commit.message}\n\n${commit.mark?.line ?? ''}`);
      const tree = new Map(trees.get(commit.base));
      for (const file of commit.files) {
        tree.set(file.path, file.content);
      }
      for (const path of commit.deleting) {
        tree.delete(path);
      }
      trees.set(sha, tree);

      if (
        head !== undefined &&
        head !== commit.base &&
        head !== commit.replacing &&
        !(commit.mark !== null && message.endsWith(`\n${commit.mark.line}`))
      ) {
        throw new BranchTakenError(commit.branch);
      }

      branches.set(key, sha);
      return sha;
    },
  });
  const pullRequests = partial<PullRequestPort>({
    newestFromBranch: async (_workspace, repository, branch) => {
      const newest = pulls
        .filter(
          (each) =>
            each.repository === repository.value && each.branch === branch,
        )
        .pop();

      return newest ? snapshotOf(newest) : null;
    },
    open: async (opening) => {
      if (failing.open > 0) {
        failing.open -= 1;
        throw new Error('GitHub did not answer');
      }
      if (
        pulls.some(
          (each) =>
            each.repository === opening.repository.value &&
            each.branch === opening.branch &&
            each.state === 'open',
        )
      ) {
        throw new Error('A pull request already exists for this branch');
      }

      const pull = {
        number: pulls.length + 1,
        repository: opening.repository.value,
        branch: opening.branch,
        state: 'open' as const,
        title: opening.title,
      };
      pulls.push(pull);
      hooks.opened(pull.number);

      return {
        number: pull.number,
        url: urlOf(pull).value,
        id: pull.number,
        repository: pull.repository,
      };
    },
    edit: async (editing) => {
      const pull = pulls.find((each) =>
        urlOf(each).equals(editing.pullRequest),
      );

      if (pull) {
        pull.title = editing.title;
      }
    },
    statusOf: async (at) => ({
      state: lagging.has(at.number)
        ? 'open'
        : (pulls.find((each) => each.number === at.number)?.state ?? 'open'),
      closedAt: null,
      gitHubId: null,
      mergeCommit: null,
      head: (() => {
        const pull = pulls.find((each) => each.number === at.number);

        return pull
          ? (branches.get(`${pull.repository} ${pull.branch}`) ?? null)
          : null;
      })(),
    }),
    close: async (at) => {
      if (failing.close > 0) {
        failing.close -= 1;
        throw new Error('GitHub did not answer');
      }

      const pull = pulls.find((each) => each.number === at.number);

      if (pull?.state === 'open') {
        pull.state = 'closed';
      }

      return null;
    },
  });

  return {
    port: new MemoryPullRequests(contents, pullRequests),
    pulls,
    failing,
    lagging,
    hooks,
    /** The team merges a change of a file of the default branch, or the removal of it. */
    changedOnMain: (path: string, text: string | null) => {
      const main = new Map(trees.get('main_1'));

      if (text === null) {
        main.delete(path);
      } else {
        main.set(path, text);
      }

      trees.set('main_1', main);
    },
    /** The files the newest commit of the branch changes or deletes, against the default branch. */
    changedOn: (branch: string, repository = HANDBOOK): string[] => {
      const main = trees.get('main_1') ?? new Map<string, string>();
      const tree =
        trees.get(branches.get(`${repository.value} ${branch}`) ?? '') ?? main;

      return [...new Set([...main.keys(), ...tree.keys()])]
        .filter((path) => main.get(path) !== tree.get(path))
        .sort();
    },
    /** A person pushes a commit of their own onto the branch. */
    pushedByAPerson: (branch: string, repository = HANDBOOK) => {
      next += 1;
      commits.set(`commit_${next}`, 'Fix a typo');
      branches.set(`${repository.value} ${branch}`, `commit_${next}`);
    },
    merged: (number: number) => {
      const pull = pulls.find((each) => each.number === number);

      if (pull) {
        pull.state = 'merged';
      }
    },
    closed: (number: number) => {
      const pull = pulls.find((each) => each.number === number);

      if (pull) {
        pull.state = 'closed';
      }
    },
  };
};

const proposalSets = () => {
  let stored: MemoryProposalSet | null = null;
  const failing = { save: 0 };
  const saved = (set: MemoryProposalSet): MemoryProposalSet =>
    MemoryProposalSet.rehydrate({
      id: set.id,
      taskId: set.taskId,
      workspaceId: set.workspaceId,
      proposals: set.proposals,
      pullRequests: set.pullRequests,
      job: set.job,
      version: set.version + 1,
      discarded: set.isDiscarded,
      failures: set.failures,
    });

  const repository = partial<MemoryProposalSetRepository>({
    nextDueJob: async (now) => (stored?.isDue(now) ? stored : null),
    withId: async () => stored,
    forTaskLocked: async () => stored,
    writtenTo: async () => (stored ? [stored] : []),
    add: async (set) => {
      if (stored !== null) {
        throw new MemoryProposalSetAlreadyOpenError(set.taskId.value);
      }

      stored = saved(set);
    },
    save: async (set) => {
      if (stored === null || stored.version !== set.version) {
        throw new MemoryProposalSetVersionConflictError(set.id.value);
      }
      if (
        failing.save > 0 &&
        set.proposals.some((each) => each.state === 'opened')
      ) {
        failing.save -= 1;
        throw new Error('the database went away');
      }

      stored = set.isDeleted ? null : saved(set);
    },
  });

  return {
    repository,
    failing,
    get current(): MemoryProposalSet | null {
      return stored;
    },
    put: (set: MemoryProposalSet) => {
      stored = saved(set);
    },
    remove: () => {
      stored = null;
    },
  };
};

const fileOf = (text: string) =>
  MemoryFile.of({
    content: `${text}\n`,
    digest: createHash('sha256').update(`${text}\n`).digest('hex'),
    body: MemoryBody.of(text),
    repository: null,
    paths: [],
  });

const memorySet = (
  writable: boolean,
  teamId = TEAM,
  repository = HANDBOOK,
  holds = 'queues',
  path = 'memory',
  id = `set_${teamId.value}`,
  text = 'Queues drain.',
) =>
  MemorySet.create({
    id: MemorySetId.of(id),
    workspaceId: WORKSPACE,
    teamId,
    keys: { line: null, station: null },
    source: MemorySetSource.of({
      repository: repository.value,
      path,
    }),
    writable,
    files: [{ name: MemoryName.of(holds), file: fileOf(text) }],
    lines: [],
    revisions: () => MemoryRevisionId.of('revision_1'),
    at: new Date('2026-12-01T00:00:00Z'),
    by: ChangeActor.spotlight(WORKSPACE),
  });

const proposalOf = (id: string, text: string, teamId = TEAM) =>
  MemoryProposal.remembering({
    id: MemoryProposalId.of(id),
    body: MemoryBody.of(text),
    scope: MemoryScope.of({ teamId }),
    provenance: MemoryProvenance.of({
      taskId: TASK,
      runId: RUN,
      steps: [1],
      notes: [],
    }),
    recordedAt: new Date('2026-12-01T00:00:00Z'),
  });

const wishOf = (id: string, text = 'Queues drain.') =>
  MemoryProposal.forgetting({
    id: MemoryProposalId.of(id),
    forgotten: {
      key: MemoryKey.parse('queues'),
      body: MemoryBody.of(text),
      scope: MemoryScope.of({ teamId: TEAM }),
    },
    reason: 'The queue is gone.',
    provenance: MemoryProvenance.of({
      taskId: TASK,
      runId: RUN,
      steps: [2],
      notes: [],
    }),
    recordedAt: new Date('2026-12-01T00:00:00Z'),
  });

const accepted = (
  set: MemoryProposalSet,
  proposal: MemoryProposal,
): MemoryProposalSet =>
  set.remember(proposal).accept({
    runId: RUN,
    id: proposal.id,
    by: UserId.of('user_1'),
    at: new Date('2026-12-01T00:00:00Z'),
  });

const drafting = () => {
  let now = new Date('2026-12-10T09:00:00Z');
  const host = gitHub();
  const sets = proposalSets();
  const writable = { now: true };
  /** The folder the team's memory set sends, and the memory it holds. */
  const folder = {
    path: 'memory',
    holds: 'queues',
    set: `set_${TEAM.value}`,
    text: 'Queues drain.',
  };
  const reported: unknown[] = [];
  const read: { hook: () => void } = { hook: () => undefined };
  /** Memory sets of teams that remember nothing here. */
  const sharing: { now: readonly MemorySet[] } = { now: [] };
  const memorySets = partial<MemorySetRepository>({
    ofTeam: async (teamId) => {
      const found = [
        teamId.equals(OTHER_TEAM)
          ? memorySet(writable.now, OTHER_TEAM, API)
          : memorySet(
              writable.now,
              TEAM,
              HANDBOOK,
              folder.holds,
              folder.path,
              folder.set,
              folder.text,
            ),
      ];

      read.hook();

      return found;
    },
    sending: async ({ source }) =>
      sharing.now.filter((each) => each.source?.equals(source)),
  });
  const service = new DraftMemoryPullRequests(
    sets.repository,
    memorySets,
    host.port,
    partial<RunLinksPort>({ runPage: async () => null }),
    { now: () => now, sleep: async () => undefined },
    { inTransaction: <T>(work: () => Promise<T>) => work() },
    QUIET,
    { report: (error) => reported.push(error) },
    telemetryInMemory(),
  );

  sets.put(
    accepted(
      MemoryProposalSet.create({
        id: MemoryProposalSetId.of('proposals_1'),
        taskId: TASK,
        workspaceId: WORKSPACE,
      }),
      proposalOf('proposal_1', 'Uploads retry in the request.'),
    ),
  );

  const drafts = new MemoryDrafts(
    partial<TeamDirectoryPort>({ find: async () => null }),
    memorySets,
    partial<LinesPort>({ ofTeam: async () => [] }),
    sets.repository,
  );

  return {
    host,
    sets,
    writable,
    folder,
    sharing,
    reported,
    read,
    /** The file the review page shows for each proposal, in order. */
    shownFiles: async (): Promise<(string | null)[]> => {
      const current = sets.current;

      if (!current) {
        return [];
      }

      const team = await drafts.teamOf(TEAM);
      const placements = await drafts.placementsOf(current, current.proposals, [
        team,
      ]);

      return current.proposals.map(
        (each) =>
          drafts.draftOf(
            each,
            team,
            placements.find((one) => one.proposal.id.equals(each.id)),
          ).file,
      );
    },
    /** Runs every drafting due, letting time pass between them, until none is left. */
    settle: async (rounds = 12) => {
      for (let round = 0; round < rounds; round += 1) {
        await service.processDue();
        await service.idle();
        now = new Date(now.getTime() + 60 * 60 * 1000);
      }
    },
    remember: (id: string, text: string, teamId = TEAM) => {
      const current = sets.current;

      if (current) {
        sets.put(accepted(current, proposalOf(id, text, teamId)));
      }
    },
    wish: (id: string) => {
      const current = sets.current;

      if (current) {
        sets.put(accepted(current, wishOf(id)));
      }
    },
    accept: (id: string) => {
      const current = sets.current;

      if (current) {
        sets.put(
          current.accept({
            runId: RUN,
            id: MemoryProposalId.of(id),
            by: UserId.of('user_1'),
            at: new Date('2026-12-01T00:00:00Z'),
          }),
        );
      }
    },
    proposeOnly: (id: string, text: string) => {
      const current = sets.current;

      if (current) {
        sets.put(current.remember(proposalOf(id, text)));
      }
    },
  };
};

const statesOf = (set: MemoryProposalSet | null) =>
  set?.proposals.map((each) => [each.id.value, each.state]) ?? [];

describe('drafting memory pull requests', () => {
  it('writes nothing a person has not accepted yet', async () => {
    const { host, sets, settle, proposeOnly } = drafting();

    await settle();
    proposeOnly('proposal_2', 'Queues drain oldest first.');
    await settle();

    expect(statesOf(sets.current)).toEqual([
      ['proposal_1', 'opened'],
      ['proposal_2', 'proposed'],
    ]);
    expect(host.pulls.map((each) => each.title)).toEqual([
      'Remember: uploads-retry-in-the-request.md',
    ]);
  });

  it('shows each accepted proposal at the file its drafting then writes, twins of one batch apart', async () => {
    const { sets, settle, remember, shownFiles } = drafting();
    const same = 'Uploads retry in the request and not from a queue';

    remember('proposal_2', `${same}, ever.`);
    remember('proposal_3', `${same}, at all.`);

    const shown = await shownFiles();

    await settle();

    expect(statesOf(sets.current).map(([, state]) => state)).toEqual([
      'opened',
      'opened',
      'opened',
    ]);
    expect(
      sets.current?.proposals.map(
        (each) => each.written && `memory/${each.written.name.value}.md`,
      ),
    ).toEqual(shown);
    expect(new Set(shown).size).toBe(3);
    expect(await shownFiles()).toEqual(shown);
  });

  it('shows an applied memory under its own name after its memory set moved with its files, and beside it the file a new one is then written to', async () => {
    const work = drafting();
    const { host, sets, settle, folder, writable, shownFiles } = work;
    const name = 'uploads-retry-in-the-request';

    await settle();
    host.merged(1);
    const merged = sets.current
      ?.pullRequestSettled({
        url: PullRequestUrl.of('https://github.com/acme/handbook/pull/1'),
        merged: true,
        at: new Date(),
      })
      .applied({
        set: {
          id: MemorySetId.of(`set_${TEAM.value}`),
          source: MemorySetSource.of({
            repository: HANDBOOK.value,
            path: 'memory',
          }),
        },
        stood: [MemoryName.of(name)],
        gone: [],
        at: new Date(),
      });
    if (merged) {
      sets.put(merged);
    }
    folder.path = 'memory/moved';
    folder.holds = name;
    work.proposeOnly('proposal_2', 'Uploads retry in the request!');

    const shown = await shownFiles();
    expect(shown).toEqual([
      `memory/moved/${name}.md`,
      `memory/moved/${name}-2.md`,
    ]);

    writable.now = false;
    expect((await shownFiles())[0]).toBe(shown[0]);
    writable.now = true;

    // The team deletes its memory set and creates it anew at the same place.
    folder.set = 'set_new';
    expect((await shownFiles())[0]).toBe(shown[0]);
    folder.set = `set_${TEAM.value}`;

    work.accept('proposal_2');
    await settle();
    expect(await shownFiles()).toEqual(shown);
    expect(sets.current?.proposals[1]?.written).toMatchObject({
      name: MemoryName.of(`${name}-2`),
      folder: 'memory/moved',
    });
  });

  it('shows a memory in the file its open pull request holds after its memory set moved, and one proposed before it in the file the next drafting writes', async () => {
    const work = drafting();
    const { sets, settle, folder, writable, shownFiles } = work;

    work.proposeOnly('proposal_2', 'Queues drain oldest first.');
    work.remember('proposal_3', 'Queues drain oldest first!');
    await settle();
    folder.path = 'memory/moved';

    const shown = await shownFiles();
    expect(shown).toEqual([
      'memory/uploads-retry-in-the-request.md',
      'memory/moved/queues-drain-oldest-first-2.md',
      'memory/queues-drain-oldest-first.md',
    ]);

    writable.now = false;
    const readOnly = await shownFiles();
    expect([readOnly[0], readOnly[2]]).toEqual([shown[0], shown[2]]);
    writable.now = true;

    work.accept('proposal_2');
    await settle();
    expect(await shownFiles()).toEqual([
      'memory/moved/uploads-retry-in-the-request.md',
      shown[1],
      'memory/moved/queues-drain-oldest-first.md',
    ]);
    expect(statesOf(sets.current).map(([, state]) => state)).toEqual([
      'opened',
      'opened',
      'opened',
    ]);
  });

  it('waits without stalling while no memory set can take an accepted proposal', async () => {
    const { sets, settle, writable } = drafting();

    writable.now = false;
    await settle();

    expect(statesOf(sets.current)).toEqual([['proposal_1', 'accepted']]);
    expect(sets.current?.proposals[0]?.waitsForFolder).toBe(true);
    expect(sets.current?.stalled).toBe(false);
    expect(sets.current?.hasPendingJob).toBe(false);
  });

  it('drafts again what it found no folder for, when a memory set became writable while that drafting ran', async () => {
    const { host, sets, settle, writable, read } = drafting();

    writable.now = false;
    read.hook = () => {
      read.hook = () => undefined;
      writable.now = true;

      const current = sets.current;

      const changed = current?.foldersChangedIn(TEAM);

      if (changed && changed !== current) {
        sets.put(changed);
      }
    };
    await settle();

    expect(statesOf(sets.current)).toEqual([['proposal_1', 'opened']]);
    expect(host.pulls).toHaveLength(1);
  });

  it('opens one pull request for the waiting proposals and records them opened in it', async () => {
    const { host, sets, settle } = drafting();

    await settle();

    expect(host.pulls.map((each) => [each.number, each.state])).toEqual([
      [1, 'open'],
    ]);
    expect(statesOf(sets.current)).toEqual([['proposal_1', 'opened']]);
    expect(sets.current?.hasPendingJob).toBe(false);
  });

  it('takes up the branch and pull request it wrote when saving what it wrote failed, instead of wedging', async () => {
    const { host, sets, settle } = drafting();
    sets.failing.save = 1;

    await settle();

    expect(host.pulls.map((each) => [each.number, each.state])).toEqual([
      [1, 'open'],
    ]);
    expect(statesOf(sets.current)).toEqual([['proposal_1', 'opened']]);
    expect(sets.current?.pullRequests.in(HANDBOOK)?.number).toBe(1);
  });

  it('drafts again what a person accepted while a drafting ran, once that drafting finds the set changed', async () => {
    const { host, sets, settle, proposeOnly } = drafting();
    proposeOnly('proposal_2', 'Queues drain oldest first.');
    host.hooks.opened = () => {
      host.hooks.opened = () => undefined;
      const current = sets.current;

      if (current) {
        sets.put(
          current.accept({
            runId: RUN,
            id: MemoryProposalId.of('proposal_2'),
            by: UserId.of('user_1'),
            at: new Date(),
          }),
        );
      }
    };

    await settle(1);

    expect(sets.current?.hasPendingJob).toBe(true);

    await settle();

    expect(host.pulls.map((each) => each.number)).toEqual([1]);
    expect(statesOf(sets.current)).toEqual([
      ['proposal_1', 'opened'],
      ['proposal_2', 'opened'],
    ]);
  });

  it('takes up its own work when a proposal came in while it drafted, and writes both', async () => {
    const { host, sets, settle, remember } = drafting();
    host.failing.open = 1;

    await settle();
    remember('proposal_2', 'Queues drain oldest first.');
    await settle();

    expect(host.pulls.map((each) => each.number)).toEqual([1]);
    expect(statesOf(sets.current)).toEqual([
      ['proposal_1', 'opened'],
      ['proposal_2', 'opened'],
    ]);
  });

  it('opens a new pull request from a new branch once the last one merged unheard, and never writes into a merged one', async () => {
    const { host, sets, settle, remember } = drafting();

    await settle();
    host.merged(1);
    remember('proposal_2', 'Queues drain oldest first.');
    await settle();

    expect(
      host.pulls.map((each) => [each.number, each.branch, each.state]),
    ).toEqual([
      [1, 'spotlight/memory-task0001', 'merged'],
      [2, 'spotlight/memory-task0001-2', 'open'],
    ]);
    expect(statesOf(sets.current)).toEqual([
      ['proposal_1', 'merged'],
      ['proposal_2', 'opened'],
    ]);
    expect(sets.current?.proposals[1]?.written?.pullRequest.value).toBe(
      'https://github.com/acme/handbook/pull/2',
    );
    expect(
      sets.current
        ?.pullRequestSettled({
          url: PullRequestUrl.of('https://github.com/acme/handbook/pull/1'),
          merged: true,
          at: new Date(),
        })
        .proposals.map((each) => each.state),
    ).toEqual(['merged', 'opened']);
  });

  it('leaves a branch a person pushed to as it is, without dead-lettering, and keeps the new proposal waiting', async () => {
    const { host, sets, settle, remember } = drafting();

    await settle();
    host.pushedByAPerson('spotlight/memory-task0001');
    remember('proposal_2', 'Queues drain oldest first.');
    await settle();

    expect(host.pulls.map((each) => [each.number, each.state])).toEqual([
      [1, 'open'],
    ]);
    expect(statesOf(sets.current)).toEqual([
      ['proposal_1', 'opened'],
      ['proposal_2', 'accepted'],
    ]);
    expect(sets.current?.hasPendingJob).toBe(false);
    expect(sets.current?.pullRequests.isHeld(HANDBOOK)).toBe(true);
    expect(() =>
      sets.current?.reject({
        runId: RUN,
        id: MemoryProposalId.of('proposal_1'),
        by: UserId.of('user_1'),
        at: new Date(),
      }),
    ).toThrow(MemoryInHeldPullRequestError);
  });

  it('closes a pull request left with nothing only after recording it closing, and rejects nothing when the close comes back', async () => {
    const { host, sets, settle, writable } = drafting();

    await settle();
    writable.now = false;
    host.failing.close = 2;
    const current = sets.current;
    if (current) {
      sets.put(
        current
          .reject({
            runId: RUN,
            id: MemoryProposalId.of('proposal_1'),
            by: UserId.of('user_1'),
            at: new Date(),
          })
          .remember(proposalOf('proposal_2', 'Queues drain.'))
          .accept({
            runId: RUN,
            id: MemoryProposalId.of('proposal_2'),
            by: UserId.of('user_1'),
            at: new Date(),
          }),
      );
    }
    await settle();

    expect(host.pulls.map((each) => [each.number, each.state])).toEqual([
      [1, 'closed'],
    ]);
    expect(statesOf(sets.current)).toEqual([
      ['proposal_1', 'closed'],
      ['proposal_2', 'accepted'],
    ]);
    expect(
      sets.current
        ?.pullRequestSettled({
          url: PullRequestUrl.of('https://github.com/acme/handbook/pull/1'),
          merged: false,
          at: new Date(),
        })
        .proposals.map((each) => each.state),
    ).toEqual(['closed', 'accepted']);
  });

  it('closes the open pull requests of a deleted task, then lets the set go', async () => {
    const { host, sets, settle } = drafting();

    await settle();
    const current = sets.current;
    if (current) {
      sets.put(current.discard(new Date()));
    }
    await settle();

    expect(host.pulls.map((each) => [each.number, each.state])).toEqual([
      [1, 'closed'],
    ]);
    expect(sets.current).toBeNull();
  });

  it('records the pull request it opened in one repository while another refuses every commit, and drafts that one again later', async () => {
    const { host, sets, settle, remember } = drafting();
    host.failing.refusing.add(API.value);
    remember('proposal_2', 'Deploys wait for the queue.', OTHER_TEAM);

    await settle();

    expect(
      host.pulls.map((each) => [each.repository, each.number, each.state]),
    ).toEqual([['acme/handbook', 1, 'open']]);
    expect(statesOf(sets.current)).toEqual([
      ['proposal_1', 'opened'],
      ['proposal_2', 'accepted'],
    ]);

    host.failing.refusing.clear();
    remember('proposal_3', 'Deploys roll back on red.', OTHER_TEAM);
    await settle();

    expect(statesOf(sets.current)).toEqual([
      ['proposal_1', 'opened'],
      ['proposal_2', 'opened'],
      ['proposal_3', 'opened'],
    ]);
  });

  it('names its pull request by the file it writes, never by what the agent wrote', async () => {
    const { host, sets, settle } = drafting();
    const current = sets.current;
    if (current) {
      sets.put(
        accepted(
          current,
          proposalOf('proposal_2', 'Fixes #42 for @octocat: retry uploads.'),
        ),
      );
    }

    await settle();

    expect(host.pulls.map((each) => each.title)).toEqual([
      'Remember: uploads-retry-in-the-request.md and 1 more',
    ]);
  });

  it('writes a memory into another file than one of its task that merged and is not applied yet', async () => {
    const { host, sets, settle, remember } = drafting();

    await settle();
    host.merged(1);
    remember('proposal_2', 'Uploads retry: in the request.');
    await settle();

    expect(
      sets.current?.proposals.map((each) => [
        each.state,
        each.written?.name.value,
      ]),
    ).toEqual([
      ['merged', 'uploads-retry-in-the-request'],
      ['opened', 'uploads-retry-in-the-request-2'],
    ]);
  });

  it('writes a memory into another file than one that another team’s memory set of the same folder holds', async () => {
    const { sets, settle, remember, sharing } = drafting();

    sharing.now = [memorySet(true, OTHER_TEAM, HANDBOOK, 'deploys-wait')];
    remember('proposal_2', 'Deploys wait.');
    await settle();

    expect(sets.current?.proposals[1]?.written?.name.value).toBe(
      'deploys-wait-2',
    );
  });

  it('opens no second pull request from a branch whose pull request merged while it drafted, and settles what it held', async () => {
    const { host, sets, settle, remember } = drafting();

    await settle();
    host.merged(1);
    host.lagging.add(1);
    remember('proposal_2', 'Queues drain oldest first.');
    await settle(1);

    expect(host.pulls.map((each) => [each.number, each.state])).toEqual([
      [1, 'merged'],
    ]);
    expect(statesOf(sets.current)).toEqual([
      ['proposal_1', 'merged'],
      ['proposal_2', 'accepted'],
    ]);

    host.lagging.clear();
    await settle();

    expect(
      host.pulls.map((each) => [each.number, each.branch, each.state]),
    ).toEqual([
      [1, 'spotlight/memory-task0001', 'merged'],
      [2, 'spotlight/memory-task0001-2', 'open'],
    ]);
  });

  it('opens no new pull request over one a person closed after saving what it opened failed', async () => {
    const { host, sets, settle } = drafting();
    sets.failing.save = 1;
    host.hooks.opened = (number) => host.closed(number);

    await settle();

    expect(host.pulls.map((each) => [each.number, each.state])).toEqual([
      [1, 'closed'],
    ]);
    expect(statesOf(sets.current)).toEqual([['proposal_1', 'closed']]);
  });

  it('closes a pull request a drafting opened while its task was deleted, then lets the set go', async () => {
    const { host, sets, settle } = drafting();
    host.hooks.opened = () => {
      const current = sets.current;
      if (current) {
        sets.put(current.discard(new Date()));
      }
    };

    await settle();

    expect(host.pulls.map((each) => [each.number, each.state])).toEqual([
      [1, 'closed'],
    ]);
    expect(sets.current).toBeNull();
  });

  it('closes a pull request a drafting opened after another drafting took its only proposal out', async () => {
    const { host, sets, settle } = drafting();
    host.hooks.opened = () => {
      const current = sets.current;

      if (current) {
        sets.put(
          current
            .reject({
              runId: RUN,
              id: MemoryProposalId.of('proposal_1'),
              by: UserId.of('user_1'),
              at: new Date(),
            })
            .drafted({
              opened: [],
              found: [],
              held: [],
              emptied: [],
              unwritable: [],
              failed: [],
              at: new Date(),
            }),
        );
      }
    };

    await settle();

    expect(host.pulls.map((each) => [each.number, each.state])).toEqual([
      [1, 'closed'],
    ]);
    expect(statesOf(sets.current)).toEqual([['proposal_1', 'closed']]);
    expect(sets.current?.stalled).toBe(false);
  });

  it('closes every pull request a drafting opened after the set of its deleted task went, though the code host does not answer at first', async () => {
    const { host, sets, settle, remember } = drafting();
    remember('proposal_2', 'Deploys wait for the queue.', OTHER_TEAM);
    host.hooks.opened = (number) => {
      if (number === 2) {
        sets.remove();
      }
    };
    host.failing.close = 2;

    await settle();

    expect(
      host.pulls.map((each) => [each.repository, each.number, each.state]),
    ).toEqual([
      ['acme/handbook', 1, 'closed'],
      ['acme/api', 2, 'closed'],
    ]);
    expect(sets.current).toBeNull();
  });

  it('closes the pull request in each repository when a task is deleted before Spotlight stored that it opened them', async () => {
    const { host, sets, settle, remember } = drafting();
    remember('proposal_2', 'Deploys wait for the queue.', OTHER_TEAM);
    sets.failing.save = 1;

    await settle(1);

    expect(host.pulls.map((each) => each.state)).toEqual(['open', 'open']);
    expect(sets.current?.pullRequests.all).toEqual([]);

    const current = sets.current;

    if (current) {
      sets.put(current.discard(new Date()));
    }

    await settle();

    expect(
      host.pulls.map((each) => [each.repository, each.number, each.state]),
    ).toEqual([
      ['acme/handbook', 1, 'closed'],
      ['acme/api', 2, 'closed'],
    ]);
    expect(sets.current).toBeNull();
  });

  it('leaves nothing behind when a drafting that opened nothing ends after the set of its deleted task went', async () => {
    const { host, sets, read, writable, settle } = drafting();
    writable.now = false;
    read.hook = () => sets.remove();

    await settle();

    expect(host.pulls).toEqual([]);
    expect(sets.current).toBeNull();
  });

  it('records a repository it keeps failing to write to, with the reason, gives up quietly and drafts it again once revived', async () => {
    const { host, sets, settle, remember, reported } = drafting();
    host.failing.refusing.add(API.value);
    remember('proposal_2', 'Deploys wait for the queue.', OTHER_TEAM);

    await settle();

    expect(
      sets.current?.failures.map((each) => [
        each.repository.value,
        each.reason,
      ]),
    ).toEqual([['acme/api', 'Repository was archived so is read-only']]);
    expect(sets.current?.hasPendingJob).toBe(false);
    expect(sets.current?.stalled).toBe(true);
    expect(reported.length).toBeGreaterThan(0);
    expect(
      reported.every(
        (each) =>
          each instanceof Error &&
          each.message === 'Repository was archived so is read-only',
      ),
    ).toBe(true);

    host.failing.refusing.clear();
    const stalled = sets.current;
    if (stalled) {
      sets.put(stalled.revive());
    }
    await settle();

    expect(statesOf(sets.current)).toEqual([
      ['proposal_1', 'opened'],
      ['proposal_2', 'opened'],
    ]);
    expect(sets.current?.failures).toEqual([]);
    expect(sets.current?.stalled).toBe(false);
  });

  it('leaves a pull request a person pushed to open when its memory set stops taking memories', async () => {
    const { host, sets, settle, remember, writable } = drafting();

    await settle();
    host.pushedByAPerson('spotlight/memory-task0001');
    remember('proposal_2', 'Queues drain oldest first.');
    await settle();
    writable.now = false;
    remember('proposal_3', 'Queues drain in order.');
    await settle();

    expect(host.pulls.map((each) => [each.number, each.state])).toEqual([
      [1, 'open'],
    ]);
    expect(sets.current?.pullRequests.isHeld(HANDBOOK)).toBe(true);
  });

  it('settles only what a pull request it found merged actually held, and drafts the rest anew', async () => {
    const { host, sets, settle, remember } = drafting();
    host.hooks.opened = (number) => {
      host.hooks.opened = () => undefined;
      host.merged(number);
      remember('proposal_2', 'Queues drain oldest first.');
    };

    await settle();

    expect(
      host.pulls.map((each) => [each.number, each.branch, each.state]),
    ).toEqual([
      [1, 'spotlight/memory-task0001', 'merged'],
      [2, 'spotlight/memory-task0001-2', 'open'],
    ]);
    expect(statesOf(sets.current)).toEqual([
      ['proposal_1', 'merged'],
      ['proposal_2', 'opened'],
    ]);
  });

  it('leaves open a pull request a person pushed to that no drafting saw yet, when its memory set stops taking memories', async () => {
    const { host, sets, settle, remember, writable } = drafting();

    await settle();
    host.pushedByAPerson('spotlight/memory-task0001');
    writable.now = false;
    remember('proposal_2', 'Queues drain oldest first.');
    await settle();

    expect(host.pulls.map((each) => [each.number, each.state])).toEqual([
      [1, 'open'],
    ]);
    expect(sets.current?.pullRequests.isHeld(HANDBOOK)).toBe(true);
  });

  it('keeps a pull request marked closing open once a person pushed to it before Spotlight closed it', async () => {
    const { host, sets, settle, remember, writable } = drafting();

    await settle();
    writable.now = false;
    host.failing.close = 1;
    remember('proposal_2', 'Queues drain oldest first.');
    await settle(1);
    expect(
      sets.current?.pullRequests.closing.map((each) => each.number),
    ).toEqual([1]);

    host.pushedByAPerson('spotlight/memory-task0001');
    await settle();

    expect(host.pulls.map((each) => [each.number, each.state])).toEqual([
      [1, 'open'],
    ]);
    expect(sets.current?.pullRequests.isHeld(HANDBOOK)).toBe(true);
    expect(sets.current?.pullRequests.closing).toEqual([]);
    expect(statesOf(sets.current)).toEqual([
      ['proposal_1', 'opened'],
      ['proposal_2', 'accepted'],
    ]);
    expect(() =>
      sets.current?.reject({
        runId: RUN,
        id: MemoryProposalId.of('proposal_1'),
        by: UserId.of('user_1'),
        at: new Date(),
      }),
    ).toThrow(MemoryInHeldPullRequestError);
  });

  describe('an accepted wish to forget a memory', () => {
    const BRANCH = 'spotlight/memory-task0001';
    const wished = async (state: 'accepted' | 'opened') => {
      const run = drafting();

      run.wish('wish_1');
      if (state === 'opened') {
        await run.settle();
        expect(run.host.changedOn(BRANCH)).toContain('memory/queues.md');
        // Something else to write, so that the pull request is drafted again.
        run.remember('proposal_2', 'Deploys wait for the queue.');
      }

      return run;
    };
    const wishIn = (set: MemoryProposalSet | null) => {
      const wish = set?.proposals.find((each) => each.id.value === 'wish_1');

      return wish?.teamWasFirst ? 'let go' : wish?.state;
    };

    it('deletes its file in the pull request of the task', async () => {
      const { host, sets, settle } = await wished('accepted');

      await settle();

      expect(host.changedOn(BRANCH)).toEqual([
        'memory/queues.md',
        'memory/uploads-retry-in-the-request.md',
      ]);
      expect(wishIn(sets.current)).toBe('opened');
    });

    it('deletes it although its lines end another way on the default branch', async () => {
      const { host, sets, settle } = await wished('accepted');
      host.changedOnMain('memory/queues.md', 'Queues drain.\r\n');

      await settle();

      expect(host.changedOn(BRANCH)).toContain('memory/queues.md');
      expect(wishIn(sets.current)).toBe('opened');
    });

    it.each(['accepted', 'opened'] as const)(
      'is let go while %s, with nothing deleted, once the team rewrote the memory',
      async (state) => {
        const { host, sets, folder, settle } = await wished(state);
        folder.text = 'Queues drain oldest first.';
        host.changedOnMain('memory/queues.md', 'Queues drain oldest first.\n');

        await settle();

        expect(host.changedOn(BRANCH)).not.toContain('memory/queues.md');
        expect(wishIn(sets.current)).toBe('let go');
        expect(statesOf(sets.current)[0]).toEqual(['proposal_1', 'opened']);
      },
    );

    it.each(['accepted', 'opened'] as const)(
      'is let go while %s once the team merged a rewrite that no apply brought in yet',
      async (state) => {
        const { host, sets, settle } = await wished(state);
        host.changedOnMain('memory/queues.md', 'Queues drain oldest first.\n');

        await settle();

        expect(host.changedOn(BRANCH)).not.toContain('memory/queues.md');
        expect(wishIn(sets.current)).toBe('let go');
        expect(statesOf(sets.current)[0]).toEqual(['proposal_1', 'opened']);
      },
    );

    it.each(['accepted', 'opened'] as const)(
      'waits while %s for the apply that tells what became of a file gone from the default branch, and is then let go',
      async (state) => {
        const { host, sets, folder, settle } = await wished(state);
        host.changedOnMain('memory/queues.md', null);

        await settle();

        expect(host.changedOn(BRANCH)).not.toContain('memory/queues.md');
        expect(wishIn(sets.current)).toBe('accepted');
        expect(statesOf(sets.current)[0]).toEqual(['proposal_1', 'opened']);
        expect(sets.current?.failures).toEqual([]);
        expect(sets.current?.hasPendingJob).toBe(false);

        folder.holds = 'pipelines';
        const heard = sets.current?.foldersChangedIn(TEAM);
        if (heard) {
          sets.put(heard);
        }
        await settle();

        expect(wishIn(sets.current)).toBe('let go');
      },
    );

    it('is looked at again by the hourly check while its file is gone, and deletes it once the team brought it back before any apply', async () => {
      const { host, sets, settle } = await wished('accepted');
      const alone = sets.current?.reject({
        runId: RUN,
        id: MemoryProposalId.of('proposal_1'),
        by: UserId.of('user_1'),
        at: new Date(),
      });
      if (alone) {
        sets.put(alone);
      }
      host.changedOnMain('memory/queues.md', null);

      await settle();

      expect(host.pulls).toEqual([]);
      expect(wishIn(sets.current)).toBe('accepted');
      expect(sets.current?.stalled).toBe(true);

      host.changedOnMain('memory/queues.md', 'Queues drain.\n');
      const revived = sets.current?.revive();
      if (revived) {
        sets.put(revived);
      }
      await settle();

      expect(host.changedOn(BRANCH)).toEqual(['memory/queues.md']);
      expect(wishIn(sets.current)).toBe('opened');
      expect(sets.current?.stalled).toBe(false);
    });

    it('is no reason to write the pull request of the task anew every hour while its file is gone', async () => {
      const { host, sets, settle } = await wished('accepted');
      host.changedOnMain('memory/queues.md', null);

      await settle();

      expect(statesOf(sets.current)[0]).toEqual(['proposal_1', 'opened']);
      expect(wishIn(sets.current)).toBe('accepted');
      expect(sets.current?.stalled).toBe(false);
    });

    it('deletes the file the team brought back before any apply, in one new pull request, once the shared one closed', async () => {
      const { host, sets, settle } = await wished('accepted');
      host.changedOnMain('memory/queues.md', null);
      await settle();
      expect(host.pulls.map((each) => each.state)).toEqual(['open']);

      host.changedOnMain('memory/queues.md', 'Queues drain.\n');
      for (const pull of host.pulls) {
        pull.state = 'closed';
      }
      const current = sets.current;
      for (const { url } of current?.pullRequests.open ?? []) {
        const closed = current?.pullRequestSettled({
          url,
          merged: false,
          at: new Date(),
        });
        if (closed) {
          sets.put(closed);
        }
      }
      await settle();

      expect(host.pulls.map((each) => each.state)).toEqual(['closed', 'open']);
      expect(host.changedOn(`${BRANCH}-2`)).toEqual(['memory/queues.md']);
      expect(wishIn(sets.current)).toBe('opened');
    });

    it('is let go once no memory set holds the memory, instead of waiting until a person rejects it', async () => {
      const { sets, folder, settle } = await wished('accepted');
      folder.holds = 'pipelines';

      await settle();

      expect(wishIn(sets.current)).toBe('let go');
    });

    it('waits while Spotlight may not write to the folder of a memory that stands as it was', async () => {
      const { sets, writable, settle } = await wished('accepted');
      writable.now = false;

      await settle();

      expect(wishIn(sets.current)).toBe('accepted');
    });

    it('closes its pull request when it was all it held', async () => {
      const { host, sets, folder, settle } = await wished('accepted');
      const current = sets.current;
      if (current) {
        sets.put(
          current.reject({
            runId: RUN,
            id: MemoryProposalId.of('proposal_1'),
            by: UserId.of('user_1'),
            at: new Date(),
          }),
        );
      }
      await settle();
      expect(host.changedOn(BRANCH)).toEqual(['memory/queues.md']);

      folder.text = 'Queues drain oldest first.';
      const opened = sets.current;
      if (opened) {
        sets.put(
          accepted(
            opened,
            proposalOf('proposal_4', 'Deploys wait.', OTHER_TEAM),
          ),
        );
      }
      await settle();

      expect(host.pulls[0]?.state).toBe('closed');
      expect(wishIn(sets.current)).toBe('let go');
    });

    it.each(['rewrote it', 'merged a rewrite'] as const)(
      'stays in a pull request a person pushed to, when the team %s',
      async (how) => {
        const { host, sets, folder, settle } = await wished('opened');
        host.pushedByAPerson(BRANCH);
        host.changedOnMain('memory/queues.md', 'Queues drain oldest first.\n');
        if (how === 'rewrote it') {
          folder.text = 'Queues drain oldest first.';
        }

        await settle();

        expect(host.pulls.map((each) => each.state)).toEqual(['open']);
        expect(wishIn(sets.current)).toBe('opened');
        expect(sets.current?.pullRequests.isHeld(HANDBOOK)).toBe(true);
      },
    );
  });
});
