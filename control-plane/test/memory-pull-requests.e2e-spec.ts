import { randomUUID } from 'node:crypto';

import {
  MEMORY_FOLDERS,
  type MemoryFoldersPort,
} from '@memory/application/ports/memory-folders.port';
import {
  MEMORY_PULL_REQUESTS,
  type MemoryPullRequestDraft,
  type MemoryPullRequestsPort,
  type MemoryPullRequestState,
} from '@memory/application/ports/memory-pull-requests.port';
import { DraftMemoryPullRequests } from '@memory/application/services/draft-memory-pull-requests.service';
import { MemoryProposalSet } from '@memory/domain/aggregates/memory-proposal-set.aggregate';
import { MemoryProposal } from '@memory/domain/entities/memory-proposal.entity';
import {
  MEMORY_PROPOSAL_SETS,
  type MemoryProposalSetRepository,
} from '@memory/domain/repositories/memory-proposal-set.repository';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryProposalId } from '@memory/domain/value-objects/memory-proposal-id.vo';
import { MemoryProposalSetId } from '@memory/domain/value-objects/memory-proposal-set-id.vo';
import { MemoryProvenance } from '@memory/domain/value-objects/memory-provenance.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import type { INestApplication } from '@nestjs/common';
import { EventDelivery } from '@platform/events/event-delivery';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import {
  TRANSACTION,
  type TransactionPort,
} from '@shared-kernel/application/ports/transaction.port';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import { createTeam } from './support/team';

interface Proposed {
  readonly id: string;
  readonly body: string;
  readonly state: string;
  readonly draft: { readonly key: string; readonly file: string | null };
  readonly pullRequest: { readonly url: string; readonly state: string } | null;
}

const QUEUES = 'Queues drain oldest first.\n';

let app: INestApplication;
let db: DrizzleDatabase;
let team: Awaited<ReturnType<typeof createTeam>>;
let setId: string;
let version: number;
let files: Record<string, string> = { queues: QUEUES };
const drafts: MemoryPullRequestDraft[] = [];
const closes: number[] = [];
let pushedByAPerson = false;
const hosted: { branch: string; state: MemoryPullRequestState }[] = [];

const folders: MemoryFoldersPort = {
  filesIn: async () =>
    new Map(Object.entries(files).map(([name, text]) => [`${name}.md`, text])),
};

const pullRequests: MemoryPullRequestsPort = {
  draft: async (draft) => {
    drafts.push(draft);
    const open = hosted.findIndex(
      (each) => each.branch === draft.branch && each.state === 'open',
    );
    const number =
      open >= 0
        ? open + 1
        : hosted.push({ branch: draft.branch, state: 'open' });

    return {
      kind: 'drafted',
      number,
      url: `https://github.com/${draft.repository.value}/pull/${number}`,
    };
  },
  stateOf: async (_workspaceId, _repository, number) =>
    itemAt(hosted, number - 1)?.state ?? 'open',
  close: async (_workspaceId, _repository, number) => {
    closes.push(number);
    const pull = itemAt(hosted, number - 1);

    if (pull?.state === 'open') {
      pull.state = 'closed';
    }
  },
  closeOpenFrom: async () => {},
  heldByAPerson: async () => pushedByAPerson,
};

const reviewPath = (runId: RunId) =>
  `/api/teams/${team.teamId.value}/tasks/${team.list.id.value}/runs/${runId.value}/memories`;

const proposing = async (body: string): Promise<RunId> => {
  const runId = RunId.of(`run_${randomUUID().slice(0, 8)}`);
  const sets = app.get<MemoryProposalSetRepository>(MEMORY_PROPOSAL_SETS);
  await app.get<TransactionPort>(TRANSACTION).inTransaction(async () => {
    const existing = await sets.forTaskLocked(team.list.id);
    const remembered = (
      existing ??
      MemoryProposalSet.create({
        id: MemoryProposalSetId.of(randomUUID()),
        taskId: team.list.id,
        workspaceId: team.workspaceId,
      })
    ).remember(
      MemoryProposal.remembering({
        id: MemoryProposalId.of(randomUUID()),
        body: MemoryBody.of(body),
        scope: MemoryScope.of({ teamId: team.teamId }),
        provenance: MemoryProvenance.of({
          taskId: team.list.id,
          runId,
          steps: [3],
          notes: [],
        }),
        recordedAt: new Date(),
      }),
    );

    if (existing) {
      await sets.save(remembered);
    } else {
      await sets.add(remembered);
    }
  });

  return runId;
};

const proposalsOf = async (runId: RunId): Promise<Proposed[]> =>
  bodyOf<{ memories: Proposed[] }>(
    await served(app)
      .get(reviewPath(runId))
      .set(TEST_USER_HEADER, team.owner.value)
      .expect(200),
  ).memories;

const drafted = async (runId: RunId): Promise<Proposed[]> =>
  eventually(async () => {
    await app.get(DraftMemoryPullRequests).processDue();
    const proposals = await proposalsOf(runId);

    return proposals.every((each) => each.pullRequest !== null) && proposals;
  });

const applied = async (next: Record<string, string>) => {
  files = next;
  const updated = bodyOf<{ version: number }>(
    await served(app)
      .put(`/api/v1/resources/memory-sets/${setId}`)
      .set(TEST_USER_HEADER, team.owner.value)
      .set('If-Match', `"${version}"`)
      .send({
        source: { repository: 'acme/handbook', path: 'teams/core/memory' },
        files: next,
      })
      .expect(200),
  );
  version = updated.version;
};

beforeAll(async () => {
  app = await openApp((module) =>
    module
      .overrideProvider(MEMORY_PULL_REQUESTS)
      .useValue(pullRequests)
      .overrideProvider(MEMORY_FOLDERS)
      .useValue(folders),
  );
  db = app.get(DRIZZLE);
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `pulls-${randomUUID().slice(0, 8)}`,
  );
  const created = bodyOf<{ id: string; version: number; writable: boolean }>(
    await served(app)
      .post(`/api/v1/resources/teams/${team.teamId.value}/memory-sets`)
      .set(TEST_USER_HEADER, team.owner.value)
      .set('Idempotency-Key', randomUUID())
      .send({
        source: { repository: 'acme/handbook', path: 'teams/core/memory' },
        files,
      })
      .expect(201),
  );
  setId = created.id;
  version = created.version;

  if (!created.writable) {
    throw new Error('the memory set is not writable');
  }
}, 60_000);

afterAll(async () => {
  await app.close();
});

describe('writing what runs remember into the team’s memory folder', () => {
  it('opens one pull request for the task that writes a markdown file into the folder, and merges the proposal once an apply brings the file in', async () => {
    const runId = await proposing('Uploads retry in the request.');

    const opened = firstOf(await drafted(runId));
    const draft = itemAt(drafts, drafts.length - 1);
    expect(draft).toMatchObject({
      repository: { value: 'acme/handbook' },
      branch: `spotlight/memory-${team.list.id.value.slice(0, 8)}`,
    });
    expect(draft?.mark.startsWith('Spotlight-Memory-Proposals: ')).toBe(true);
    expect(draft?.files).toEqual([
      {
        path: 'teams/core/memory/uploads-retry-in-the-request.md',
        content: 'Uploads retry in the request.\n',
      },
    ]);

    expect(opened).toMatchObject({
      state: 'opened',
      draft: {
        key: 'uploads-retry-in-the-request',
        file: 'teams/core/memory/uploads-retry-in-the-request.md',
      },
      pullRequest: { state: 'open' },
    });

    const merged = itemAt(hosted, hosted.length - 1);
    if (merged !== undefined) {
      merged.state = 'merged';
    }
    await applied({
      ...files,
      'uploads-retry-in-the-request': 'Uploads retry in the request.\n',
    });

    await eventually(async () => {
      await app.get(EventDelivery).drain(2_000);
      return firstOf(await proposalsOf(runId))?.state === 'merged';
    });
  });

  it('writes nothing but markdown files inside the folder, never Terraform', () => {
    for (const draft of drafts) {
      for (const file of draft.files) {
        expect(file.path.startsWith('teams/core/memory/')).toBe(true);
        expect(file.path.endsWith('.md')).toBe(true);
      }
    }
  });

  it('closes the pull request once a person rejects the only proposal it holds', async () => {
    const runId = await proposing('Deploys wait for the canary.');
    const proposal = firstOf(await drafted(runId));
    const number = Number(proposal?.pullRequest?.url.split('/').pop());
    expect(itemAt(drafts, drafts.length - 1)?.branch).toBe(
      `spotlight/memory-${team.list.id.value.slice(0, 8)}-2`,
    );

    const rejected = bodyOf<{ memories: Proposed[] }>(
      await served(app)
        .post(`${reviewPath(runId)}/${proposal?.id}/reject`)
        .set(TEST_USER_HEADER, team.owner.value)
        .expect(200),
    );
    expect(firstOf(rejected.memories)?.state).toBe('closed');

    await eventually(async () => {
      await app.get(DraftMemoryPullRequests).processDue();
      return closes.includes(number);
    });
  });

  it('refuses a reject once a person pushed to the pull request, before any drafting saw it, and shows the pull request held', async () => {
    const runId = await proposing('Releases tag the merge commit.');
    const proposal = firstOf(await drafted(runId));
    pushedByAPerson = true;

    const refused = await served(app)
      .post(`${reviewPath(runId)}/${proposal?.id}/reject`)
      .set(TEST_USER_HEADER, team.owner.value)
      .expect(409);
    pushedByAPerson = false;

    expect(JSON.stringify(refused.body)).toContain(
      'Remove the memory from the pull request by hand, or close the pull request.',
    );
    const review = firstOf(await proposalsOf(runId));
    expect(review).toMatchObject({
      state: 'opened',
      pullRequest: { state: 'open', held: true },
    });
  });
});
