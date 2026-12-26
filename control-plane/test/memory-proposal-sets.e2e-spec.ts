import { createHash } from 'node:crypto';

import { MemoryProposalSet } from '@memory/domain/aggregates/memory-proposal-set.aggregate';
import { MemorySet } from '@memory/domain/aggregates/memory-set.aggregate';
import { MemoryProposal } from '@memory/domain/entities/memory-proposal.entity';
import { MemoryProposalSetAlreadyOpenError } from '@memory/domain/exceptions/memory-proposal-set-already-open.error';
import { MemoryProposalSetVersionConflictError } from '@memory/domain/exceptions/memory-proposal-set-version-conflict.error';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryFile } from '@memory/domain/value-objects/memory-file.vo';
import { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import { MemoryPath } from '@memory/domain/value-objects/memory-path.vo';
import { MemoryProposalId } from '@memory/domain/value-objects/memory-proposal-id.vo';
import { MemoryProposalSetId } from '@memory/domain/value-objects/memory-proposal-set-id.vo';
import { MemoryProvenance } from '@memory/domain/value-objects/memory-provenance.vo';
import { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import { MemorySetSource } from '@memory/domain/value-objects/memory-set-source.vo';
import { DrizzleMemoryProposalSetRepository } from '@memory/infrastructure/persistence/drizzle/repositories/memory-proposal-set.repository';
import { DrizzleMemorySets } from '@memory/infrastructure/persistence/drizzle/repositories/memory-set.repository';
import { DrizzleStandingMemories } from '@memory/infrastructure/persistence/drizzle/repositories/standing-memories.reader';
import { DrizzleTeamMemoryUse } from '@memory/infrastructure/persistence/drizzle/repositories/team-memory-use.reader';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';

const NOW = new Date('2026-09-27T10:00:00.000Z');
const FIRST = RunId.of('run_1');
const TEAM = TeamId.of('team_1');
const API = Repository.of('acme/api');
const HANDBOOK = Repository.of('acme/handbook');
const URL = PullRequestUrl.of('https://github.com/acme/handbook/pull/7');

let database: TestDatabase;
let sets: DrizzleMemoryProposalSetRepository;
let next = 0;

const newSet = () => {
  next += 1;
  return MemoryProposalSet.create({
    id: MemoryProposalSetId.of(`set_${next}`),
    taskId: TaskId.of(`task_${next}`),
    workspaceId: WorkspaceId.of('ws_1'),
  });
};

const provenance = (set: MemoryProposalSet, notes: number[] = []) =>
  MemoryProvenance.of({ taskId: set.taskId, runId: FIRST, steps: [5], notes });

const remembering = (set: MemoryProposalSet, id: string, notes?: number[]) =>
  MemoryProposal.remembering({
    id: MemoryProposalId.of(`${set.id.value}_${id}`),
    body: MemoryBody.of(
      `Never retry an upload the bucket rejected with a 403 (${id}).`,
    ),
    scope: MemoryScope.of({
      teamId: TEAM,
      lineId: LineId.of('line_1'),
      stationId: StationId.of('station_1'),
      repository: API,
      paths: [MemoryPath.of('src/uploads.ts')],
    }),
    provenance: provenance(set, notes),
    recordedAt: NOW,
  });

const forgetting = (set: MemoryProposalSet, id: string) =>
  MemoryProposal.forgetting({
    id: MemoryProposalId.of(`${set.id.value}_${id}`),
    forgotten: {
      key: MemoryKey.parse('delivery/queues'),
      body: MemoryBody.of('Queues drain oldest first.'),
      scope: MemoryScope.of({ teamId: TEAM, lineId: LineId.of('line_1') }),
    },
    reason: 'The queue was removed.',
    provenance: provenance(set),
    recordedAt: NOW,
  });

const stored = async (set: MemoryProposalSet): Promise<MemoryProposalSet> => {
  const read = await sets.forTask(set.taskId);
  if (!read) throw new Error('not stored');
  return read;
};

beforeAll(async () => {
  database = await openDatabase('memory_proposal_sets');
  sets = new DrizzleMemoryProposalSetRepository(
    new DrizzleContext(database.db),
    { dispatch: async () => {} },
  );
}, 60_000);

afterAll(async () => {
  await database.close();
});

describe('storing a task’s memory proposal set', () => {
  it('stores what a run proposed, where it applies and what it cites', async () => {
    const set = newSet();
    await sets.add(set);

    const read = await stored(set);
    await sets.save(
      read
        .remember(remembering(read, 'remembered', [4]))
        .remember(forgetting(read, 'forgotten')),
    );

    const { proposals } = await stored(set);
    const remembered = itemAt(proposals, 0);
    const forgotten = itemAt(proposals, 1);
    expect(remembered?.state).toBe('proposed');
    expect(remembered?.forgets).toBeNull();
    expect([
      remembered?.scope.lineId?.value,
      remembered?.scope.stationId?.value,
    ]).toEqual(['line_1', 'station_1']);
    expect(remembered?.scope.repository?.equals(API)).toBe(true);
    expect(remembered?.scope.paths.map((each) => each.value)).toEqual([
      'src/uploads.ts',
    ]);
    expect(remembered?.provenance.steps).toEqual([5]);
    expect(remembered?.provenance.notes).toEqual([4]);
    expect(forgotten?.forgets?.key.value).toBe('delivery/queues');
    expect(forgotten?.forgets?.reason).toBe('The queue was removed.');
    expect((await stored(set)).hasPendingJob).toBe(false);
  });

  it('stores the pull request a proposal was written in, and where, until it settles', async () => {
    const set = newSet();
    await sets.add(set);
    const read = await stored(set);
    await sets.save(read.remember(remembering(read, 'drafted')));
    const remembered = await stored(set);
    await sets.save(
      remembered.accept({
        runId: FIRST,
        id: MemoryProposalId.of(`${set.id.value}_drafted`),
        by: UserId.of('user_1'),
        at: NOW,
      }),
    );
    const waiting = await stored(set);
    const proposal = firstOf(waiting.proposals);
    expect(waiting.hasPendingJob).toBe(true);
    expect(proposal?.state).toBe('accepted');
    expect(proposal?.acceptance).toEqual({ by: UserId.of('user_1'), at: NOW });

    await sets.save(
      waiting.drafted({
        opened: [
          {
            pullRequest: {
              repository: HANDBOOK,
              branch: 'spotlight/memory-task_2',
              number: 7,
              url: URL,
            },
            written: [
              {
                proposal: proposal?.id ?? MemoryProposalId.of('none'),
                setId: MemorySetId.of('memory_set_1'),
                name: MemoryName.of('upload-403'),
                folder: 'memory',
              },
            ],
          },
        ],
        found: [],
        held: [],
        emptied: [],
        unwritable: [],
        failed: [],
        at: new Date(),
      }),
    );

    const drafted = await stored(set);
    expect(drafted.hasPendingJob).toBe(false);
    expect(firstOf(drafted.proposals)?.state).toBe('opened');
    expect(firstOf(drafted.proposals)?.acceptance?.by.value).toBe('user_1');
    expect(drafted.pullRequests.holds(URL)).toBe(true);

    await sets.save(
      drafted.applied({
        set: { id: MemorySetId.of('memory_set_1'), source: null },
        stood: [MemoryName.of('upload-403')],
        gone: [],
        at: NOW,
      }),
    );

    expect(firstOf((await stored(set)).proposals)?.state).toBe('merged');
  });

  it('finds a set by the folder it wrote into, from any memory set that sends it, until an apply brings it in', async () => {
    const set = newSet();
    await sets.add(set);
    const read = await stored(set);
    const id = MemoryProposalId.of(`${set.id.value}_shared`);
    const url = PullRequestUrl.of('https://github.com/acme/handbook/pull/8');
    const source = MemorySetSource.of({
      repository: 'Acme/Handbook',
      path: 'shared/memory',
    });
    const other = MemorySetId.of('memory_set_other');
    const found = async (
      workspace = 'ws_1',
      path = source.path,
    ): Promise<string[]> =>
      (
        await sets.writtenTo(other, {
          workspaceId: WorkspaceId.of(workspace),
          source: MemorySetSource.of({ repository: 'Acme/Handbook', path }),
        })
      ).map((each) => each.id.value);

    await sets.save(
      read
        .remember(remembering(read, 'shared'))
        .accept({ runId: FIRST, id, by: UserId.of('user_1'), at: NOW })
        .drafted({
          opened: [
            {
              pullRequest: {
                repository: HANDBOOK,
                branch: 'spotlight/memory-shared',
                number: 8,
                url,
              },
              written: [
                {
                  proposal: id,
                  setId: MemorySetId.of('memory_set_gone'),
                  name: MemoryName.of('upload-403'),
                  folder: 'shared/memory',
                },
              ],
            },
          ],
          found: [],
          held: [],
          emptied: [],
          unwritable: [],
          failed: [],
          at: NOW,
        }),
    );
    expect(await found()).toEqual([set.id.value]);
    expect(await found('ws_2')).toEqual([]);
    expect(await found('ws_1', 'shared')).toEqual([]);
    expect(await sets.writtenTo(other, null)).toEqual([]);

    await sets.save(
      (await stored(set)).pullRequestSettled({ url, merged: true, at: NOW }),
    );
    expect(await found()).toEqual([set.id.value]);

    await sets.save(
      (await stored(set)).applied({
        set: { id: other, source },
        stood: [MemoryName.of('upload-403')],
        gone: [],
        at: NOW,
      }),
    );
    expect(await found()).toEqual([]);
  });

  it('finds every memory set of a workspace that sends a folder, whatever its team', async () => {
    const memorySets = new DrizzleMemorySets(new DrizzleContext(database.db), {
      dispatch: async () => {},
    });
    const sent = async (id: string, workspace: string, path: string) => {
      const workspaceId = WorkspaceId.of(workspace);

      await memorySets.save(
        MemorySet.create({
          id: MemorySetId.of(id),
          workspaceId,
          teamId: TeamId.of(`team_of_${id}`),
          keys: { line: null, station: null },
          source: MemorySetSource.of({ repository: 'acme/handbook', path }),
          files: [],
          writable: true,
          lines: [],
          revisions: () => {
            throw new Error('it has no file');
          },
          at: NOW,
          by: ChangeActor.spotlight(workspaceId),
        }),
      );
    };

    await sent('sending_1', 'ws_sending', 'memory');
    await sent('sending_2', 'ws_sending', 'memory');
    await sent('sending_3', 'ws_sending', 'memory/delivery');
    await sent('sending_4', 'ws_other', 'memory');

    const found = await memorySets.sending({
      workspaceId: WorkspaceId.of('ws_sending'),
      source: MemorySetSource.of({
        repository: 'Acme/Handbook',
        path: 'memory',
      }),
    });

    expect(found.map((each) => each.id.value).sort()).toEqual([
      'sending_1',
      'sending_2',
    ]);
  });

  it('counts a memory the team removed before Spotlight could as forgotten once, also when two tasks wished it gone, and one it changed as standing', async () => {
    const context = new DrizzleContext(database.db);
    const memorySets = new DrizzleMemorySets(context, {
      dispatch: async () => {},
    });
    const team = TeamId.of('team_first');
    const workspaceId = WorkspaceId.of('ws_1');
    const hour = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000);
    const id = MemorySetId.of('set_first');
    let revisions = 0;
    const input = (files: Record<string, string>, at: Date) => ({
      keys: { line: null, station: null },
      source: MemorySetSource.of({
        repository: 'acme/handbook',
        path: 'first',
      }),
      files: Object.entries(files).map(([name, text]) => ({
        name: MemoryName.of(name),
        file: MemoryFile.of({
          content: text,
          digest: createHash('sha256').update(text).digest('hex'),
          body: MemoryBody.of(text),
          repository: null,
          paths: [],
        }),
      })),
      writable: true,
      lines: [],
      revisions: () => {
        revisions += 1;

        return MemoryRevisionId.of(`first_${revisions}`);
      },
      at,
      by: ChangeActor.spotlight(workspaceId),
    });
    const wish = (set: MemoryProposalSet, key: string) =>
      MemoryProposal.forgetting({
        id: MemoryProposalId.of(`${set.id.value}_${key}`),
        forgotten: {
          key: MemoryKey.parse(key),
          body: MemoryBody.of('As it was.'),
          scope: MemoryScope.of({ teamId: team }),
        },
        reason: `No more ${key}.`,
        provenance: provenance(set),
        recordedAt: NOW,
      });

    await memorySets.save(
      MemorySet.create({
        id,
        workspaceId,
        teamId: team,
        ...input({ removed: 'As it was.', changed: 'As it was.' }, hour(0)),
      }),
    );
    const applied = await memorySets.withId(id);
    if (!applied) throw new Error('not stored');
    await memorySets.save(
      applied.update(input({ changed: 'Another text.' }, hour(1))),
    );

    const set = newSet();
    await sets.add(set);
    const read = await stored(set);
    await sets.save(
      ['removed', 'changed'].reduce(
        (all, key) =>
          all
            .remember(wish(read, key))
            .accept({
              runId: FIRST,
              id: MemoryProposalId.of(`${set.id.value}_${key}`),
              by: UserId.of('user_1'),
              at: hour(1),
            })
            .outdated(MemoryProposalId.of(`${set.id.value}_${key}`), hour(2)),
        read,
      ),
    );

    const other = newSet();
    await sets.add(other);
    const second = await stored(other);
    await sets.save(
      second
        .remember(wish(second, 'removed'))
        .accept({
          runId: FIRST,
          id: MemoryProposalId.of(`${other.id.value}_removed`),
          by: UserId.of('user_2'),
          at: hour(2),
        })
        .outdated(MemoryProposalId.of(`${other.id.value}_removed`), hour(2.5)),
    );

    const known = async (from: Date, to: Date) =>
      (
        await new DrizzleTeamMemoryUse(context).between({
          workspaceId: workspaceId.value,
          teamId: team.value,
          from,
          to,
        })
      ).forgotten.map((each) => [each.key, each.body, each.reason]);

    expect(await known(hour(0), hour(3))).toEqual([
      ['removed', 'As it was.', 'No more removed.'],
    ]);
    expect(await known(hour(3), hour(4))).toEqual([]);

    const standing = new DrizzleStandingMemories(context);
    const stood = await Promise.all(
      (await stored(set)).proposals.map(async (each) =>
        each.forgets
          ? (await standing.withKeys(team, [each.forgets.key], each.settledAt))
              .length
          : null,
      ),
    );

    expect(stood).toEqual([0, 1]);
  });

  it('lists a set whose accepted proposal waits with no drafting due as stalled', async () => {
    const set = newSet();
    await sets.add(set);
    const read = await stored(set);
    await sets.save(read.remember(remembering(read, 'stalled')));
    const remembered = await stored(set);
    await sets.save(
      remembered
        .accept({
          runId: FIRST,
          id: MemoryProposalId.of(`${set.id.value}_stalled`),
          by: UserId.of('user_1'),
          at: NOW,
        })
        .deadLetter(NOW),
    );

    expect((await sets.stalled()).map((each) => each.id.value)).toContain(
      set.id.value,
    );
  });

  it('keeps a set whose accepted proposal no memory set takes out of the stalled ones, and finds it while its team’s folders may take it', async () => {
    const set = newSet();
    await sets.add(set);
    const read = await stored(set);
    await sets.save(read.remember(remembering(read, 'unwritable')));
    const remembered = await stored(set);
    const id = MemoryProposalId.of(`${set.id.value}_unwritable`);
    await sets.save(
      remembered.accept({
        runId: FIRST,
        id,
        by: UserId.of('user_1'),
        at: NOW,
      }),
    );
    const accepted = await stored(set);
    await sets.save(
      accepted.drafted({
        opened: [],
        found: [],
        held: [],
        emptied: [],
        unwritable: [id],
        failed: [],
        at: NOW,
      }),
    );

    expect((await sets.stalled()).map((each) => each.id.value)).not.toContain(
      set.id.value,
    );
    expect(
      (await sets.waitingForFolderIn(TEAM)).map((each) => each.id.value),
    ).toContain(set.id.value);

    await sets.save((await stored(set)).foldersChangedIn(TEAM));

    const redrafting = await stored(set);

    expect(redrafting.hasPendingJob).toBe(true);
    expect(redrafting.proposals[0]?.waitsForFolder).toBe(false);
    expect(
      (await sets.waitingForFolderIn(TEAM)).map((each) => each.id.value),
    ).toContain(set.id.value);
    expect(
      (await sets.waitingForFolderIn(TeamId.of('team_2'))).map(
        (each) => each.id.value,
      ),
    ).not.toContain(set.id.value);
  });

  it('refuses a second set for a task that already has one', async () => {
    const set = newSet();
    await sets.add(set);

    await expect(
      sets.add(
        MemoryProposalSet.create({
          id: MemoryProposalSetId.of(`${set.id.value}_again`),
          taskId: set.taskId,
          workspaceId: set.workspaceId,
        }),
      ),
    ).rejects.toBeInstanceOf(MemoryProposalSetAlreadyOpenError);
  });

  it('does not write over a set that changed since it was read', async () => {
    const set = newSet();
    await sets.add(set);
    const read = await stored(set);
    await sets.save(read.remember(remembering(read, 'first')));

    await expect(
      sets.save(read.remember(remembering(read, 'second'))),
    ).rejects.toBeInstanceOf(MemoryProposalSetVersionConflictError);
  });

  it('keeps the set of a deleted task until its drafting closed out, then deletes it and its proposals with it', async () => {
    const set = newSet();
    await sets.add(set);
    const read = await stored(set);
    await sets.save(read.remember(remembering(read, 'remembered')));

    await sets.save((await stored(set)).discard(new Date()));
    const discarded = await stored(set);

    expect(discarded.isDiscarded).toBe(true);
    expect(discarded.hasPendingJob).toBe(true);

    await sets.save(discarded.closedOut());

    expect(await sets.forTask(set.taskId)).toBeNull();
    const left = firstOf(
      (
        await database.db.execute(
          sql`select count(*)::int as n from memory_proposal where set_id = ${set.id.value}`,
        )
      ).rows,
    );
    expect(left?.n).toBe(0);
  });
});
