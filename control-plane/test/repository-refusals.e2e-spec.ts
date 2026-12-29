import { randomUUID } from 'node:crypto';

import { RepositoryRefusalsVersionConflictError } from '@maintenance/domain/exceptions/repository-refusals-version-conflict.error';
import { GroupingNotices } from '@maintenance/infrastructure/acl/grouping-notices.adapter';
import { DrizzleRepositoryRefusalsRepository } from '@maintenance/infrastructure/persistence/drizzle/repositories/repository-refusals.repository';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { itemAt } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { Notices } from '@work/application/services/notices.service';
import type { WorkAccess } from '@work/application/services/work-access.service';
import type { Notice } from '@work/domain/aggregates/notice.aggregate';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';
import { DrizzleNoticeRepository } from '@work/infrastructure/persistence/drizzle/repositories/notice.repository';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';

const NOW = new Date('2026-12-23T10:00:00.000Z');
const API = Repository.of('acme/api');
const DOCS = Repository.of('acme/docs');
const WORKSPACE = WorkspaceId.of('ws_1');

let database: TestDatabase;
let refusals: DrizzleRepositoryRefusalsRepository;

beforeAll(async () => {
  database = await openDatabase('repository_refusals');
  refusals = new DrizzleRepositoryRefusalsRepository(
    new DrizzleContext(database.db),
  );
}, 60_000);

afterAll(async () => {
  await database.close();
});

describe('storing the repositories GitHub refuses a team', () => {
  it('keeps them until each was read, and when they last changed', async () => {
    const team = { teamId: TeamId.of('team_1'), workspaceId: WORKSPACE };

    await refusals.save(
      (await refusals.forTeamLocked(team)).answered({
        read: [],
        refused: [API, DOCS],
        at: NOW,
      }),
    );
    const refused = await refusals.forTeamLocked(team);

    expect(refused.repositories).toEqual([API, DOCS]);
    expect(refused.changedAt).toEqual(NOW);

    await refusals.save(
      refused.answered({ read: [API, DOCS], refused: [], at: NOW }),
    );
    const read = await refusals.forTeamLocked(team);

    expect(read.repositories).toEqual([]);
    expect(read.changedAt).toEqual(new Date(NOW.getTime() + 1));
  });

  it('does not write over what changed since it was read, and goes with its workspace', async () => {
    const team = { teamId: TeamId.of('team_2'), workspaceId: WORKSPACE };
    const read = await refusals.forTeamLocked(team);
    const refused = read.answered({ read: [], refused: [API], at: NOW });

    await refusals.save(refused);
    await expect(refusals.save(refused)).rejects.toThrow(
      RepositoryRefusalsVersionConflictError,
    );

    for (const each of await refusals.ofWorkspace(WORKSPACE)) {
      await refusals.remove(each);
    }
    expect(await refusals.ofTeam(team.teamId)).toEqual([]);
  });
});

describe('the stored notice of unreadable repositories', () => {
  it('stays dismissed until another refusal, also one raised before people could dismiss it', async () => {
    const teamId = TeamId.of('team_3');
    const context = new DrizzleContext(database.db);
    const stored = new DrizzleNoticeRepository(context, {
      dispatch: async () => {},
    });
    const clock = { now: () => NOW, sleep: async () => {} };
    const work = new Notices(
      stored,
      partial<WorkAccess>({ membersOf: async () => TeamMembers.of([]) }),
      context,
      { generate: randomUUID },
      clock,
    );
    const notices = new GroupingNotices(work);
    const refused = (minutes: number) =>
      notices.causesUnreadable({
        workspaceId: WORKSPACE,
        teamId,
        refusedAt: new Date(NOW.getTime() + minutes * 60_000),
      });
    const onlyNotice = async (): Promise<Notice> => {
      const notice = itemAt(await stored.ofTeam(teamId), 0);
      if (!notice) throw new Error('not stored');

      return notice;
    };

    await work.create({
      workspaceId: WORKSPACE,
      teamId,
      addressee: null,
      form: 'advice',
      subject: 'outside causes unreadable',
      link: 'insights?tab=patterns',
      linkLabel: 'Open the patterns',
      externalLink: null,
      headline: 'GitHub refuses Spotlight the team’s pushes.',
      points: ['Check the Spotlight GitHub App.'],
      autoResolve: true,
      cameBackAt: null,
    });
    expect((await onlyNotice()).autoResolve).toBe(true);

    await refused(1);
    await stored.save((await onlyNotice()).resolveByPerson(NOW));
    await refused(1);
    expect((await onlyNotice()).resolvedAt).not.toBeNull();

    await refused(2);
    expect((await onlyNotice()).resolvedAt).toBeNull();
    expect((await onlyNotice()).autoResolve).toBe(false);
  });
});
