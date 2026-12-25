import { randomUUID } from 'node:crypto';

import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  UNIQUE_VIOLATION,
  violates,
} from '@platform/persistence/drizzle/violations';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { Notice } from '@work/domain/aggregates/notice.aggregate';
import { NoticeId } from '@work/domain/value-objects/notice-id.vo';
import { NoticeLink } from '@work/domain/value-objects/notice-link.vo';
import { NoticeSubject } from '@work/domain/value-objects/notice-subject.vo';
import { NoticeWording } from '@work/domain/value-objects/notice-wording.vo';
import { DrizzleNoticeRepository } from '@work/infrastructure/persistence/drizzle/repositories/notice.repository';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';

const TEAM = TeamId.of('team_notices');

let database: TestDatabase;
let context: DrizzleContext;
let notices: DrizzleNoticeRepository;

beforeAll(async () => {
  database = await openDatabase('notice_repository');
  context = new DrizzleContext(database.db);
  notices = new DrizzleNoticeRepository(context, { dispatch: async () => {} });
}, 60_000);

afterAll(async () => {
  await database.close();
});

const aNotice = (
  subject: string,
  over: { readonly id?: string; readonly teamId?: TeamId | null } = {},
): Notice =>
  Notice.create({
    id: NoticeId.of(over.id ?? randomUUID()),
    workspaceId: WorkspaceId.of('ws_notices'),
    teamId: over.teamId === undefined ? TEAM : over.teamId,
    addressee: null,
    form: 'advice',
    subject: NoticeSubject.of(subject),
    link: NoticeLink.of({ path: 'lines/line_1', label: 'Open the line' }),
    externalLink: null,
    wording: NoticeWording.of({ headline: 'It stalled', points: [] }),
    autoResolve: false,
    causeSince: null,
    at: new Date('2026-12-25T10:00:00.000Z'),
  });

describe('adding a notice', () => {
  it('leaves out one whose subject is stored, and lets the transaction go on', async () => {
    const other = aNotice('stored after the refusal');

    expect(await notices.add(aNotice('stored'))).toBe(true);
    await context.inTransaction(async () => {
      expect(await notices.add(aNotice('stored'))).toBe(false);
      expect(await notices.add(other)).toBe(true);
    });

    expect(await notices.find(other.id)).not.toBeNull();
  });

  it.each([
    ['a team', TEAM],
    ['the whole workspace', null],
  ])(
    'stores one of two about %s added at the same moment',
    async (_about, teamId) => {
      const subject = `raced ${teamId?.value ?? 'workspace'}`;
      let firstAdded = (): void => {};
      const untilFirstAdded = new Promise<void>((resolve) => {
        firstAdded = resolve;
      });

      // The second waits in the database on the first, which commits a moment later.
      const first = context.inTransaction(async () => {
        const stored = await notices.add(aNotice(subject, { teamId }));

        firstAdded();
        await new Promise((resolve) => setTimeout(resolve, 200));

        return stored;
      });

      await untilFirstAdded;
      const second = notices.add(aNotice(subject, { teamId }));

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
