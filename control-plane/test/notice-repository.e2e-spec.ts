import { randomUUID } from 'node:crypto';

import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  UNIQUE_VIOLATION,
  violates,
} from '@platform/persistence/drizzle/violations';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { Notice } from '@work/domain/aggregates/notice.aggregate';
import { NoticeId } from '@work/domain/value-objects/notice-id.vo';
import { NoticeLink } from '@work/domain/value-objects/notice-link.vo';
import { NoticeSubject } from '@work/domain/value-objects/notice-subject.vo';
import { NoticeWording } from '@work/domain/value-objects/notice-wording.vo';
import { DrizzleNoticeRepository } from '@work/infrastructure/persistence/drizzle/repositories/notice.repository';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import { eventually } from './support/eventually';

const TEAM = TeamId.of('team_notices');
const dispatch = vi.fn(async () => {});

let database: TestDatabase;
let context: DrizzleContext;
let notices: DrizzleNoticeRepository;

beforeAll(async () => {
  database = await openDatabase('notice_repository');
  context = new DrizzleContext(database.db);
  notices = new DrizzleNoticeRepository(context, { dispatch });
}, 60_000);

afterAll(async () => {
  await database.close();
});

const aNotice = (
  subject: string,
  over: {
    readonly id?: string;
    readonly teamId?: TeamId | null;
    readonly addressee?: UserId;
  } = {},
): Notice =>
  Notice.create({
    id: NoticeId.of(over.id ?? randomUUID()),
    workspaceId: WorkspaceId.of('ws_notices'),
    teamId: over.teamId === undefined ? TEAM : over.teamId,
    addressee: over.addressee ?? null,
    form: 'advice',
    subject: NoticeSubject.of(subject),
    link: NoticeLink.of({ path: 'lines/line_1', label: 'Open the line' }),
    externalLink: null,
    wording: NoticeWording.of({
      headline: 'It stalled',
      points: ['Look at it.'],
    }),
    autoResolve: false,
    causeSince: null,
    at: new Date('2026-12-25T10:00:00.000Z'),
  });

// Until an insert of a notice waits in the database on another transaction.
const anotherWaits = () =>
  eventually(async () => {
    const { rows } = await database.db.execute<{ waits: boolean }>(
      sql`select exists (
            select from pg_stat_activity
            where datname = current_database() and cardinality(pg_blocking_pids(pid)) > 0
              and query ilike 'insert into "notice"%'
          ) as waits`,
    );

    return rows[0]?.waits;
  });

describe('adding a notice', () => {
  it('leaves out one whose subject is stored, and lets the transaction go on', async () => {
    const other = aNotice('stored after the refusal');

    expect(await notices.add(aNotice('stored'))).toBe(true);
    dispatch.mockClear();
    await context.inTransaction(async () => {
      expect(await notices.add(aNotice('stored'))).toBe(false);
      expect(dispatch).not.toHaveBeenCalled();
      expect(await notices.add(other)).toBe(true);
    });

    expect(await notices.find(other.id)).not.toBeNull();
  });

  it.each([
    ['a team', { teamId: TEAM }],
    ['one person', { teamId: TEAM, addressee: UserId.of('user_notices') }],
    ['the whole workspace', { teamId: null }],
  ])(
    'stores one of two for %s added at the same moment',
    async (audience, over) => {
      const subject = `raced for ${audience}`;
      let firstAdded = (): void => {};
      const untilFirstAdded = new Promise<void>((resolve) => {
        firstAdded = resolve;
      });

      // The first commits only once the second waits on it.
      const first = context.inTransaction(async () => {
        const stored = await notices.add(aNotice(subject, over));

        firstAdded();
        await anotherWaits();

        return stored;
      });

      await Promise.race([untilFirstAdded, first]);
      const second = notices.add(aNotice(subject, over));

      expect(await Promise.all([first, second])).toEqual([true, false]);
    },
  );

  it('fails on an id already stored, which says nothing of its subject', async () => {
    const id = randomUUID();

    await notices.add(aNotice('first with the id', { id }));

    const refused = await notices
      .add(aNotice('second with the id', { id }))
      .catch((error: unknown) => error);

    expect(violates(refused, UNIQUE_VIOLATION, 'notice_pkey')).toBe(true);
  });
});
