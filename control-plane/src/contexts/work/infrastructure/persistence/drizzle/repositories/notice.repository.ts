import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  UNIQUE_VIOLATION,
  violates,
} from '@platform/persistence/drizzle/violations';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { Notice } from '@work/domain/aggregates/notice.aggregate';
import { NoticeVersionConflictError } from '@work/domain/exceptions/notice-version-conflict.error';
import type { NoticeRepository } from '@work/domain/repositories/notice.repository';
import { NoticeExternalLink } from '@work/domain/value-objects/notice-external-link.vo';
import type { NoticeForm } from '@work/domain/value-objects/notice-form';
import { NoticeId } from '@work/domain/value-objects/notice-id.vo';
import { NoticeLink } from '@work/domain/value-objects/notice-link.vo';
import { NoticeSubject } from '@work/domain/value-objects/notice-subject.vo';
import { NoticeWording } from '@work/domain/value-objects/notice-wording.vo';
import { notice } from '@work/infrastructure/persistence/drizzle/schemas/notice.schema';
import { and, eq, isNull } from 'drizzle-orm';

type Row = typeof notice.$inferSelect;

const toNotice = (row: Row): Notice =>
  Notice.rehydrate({
    id: NoticeId.of(row.id),
    workspaceId: WorkspaceId.of(row.workspaceId),
    teamId: row.teamId === null ? null : TeamId.of(row.teamId),
    addressee: row.addresseeId === null ? null : UserId.of(row.addresseeId),
    form: row.form,
    subject: NoticeSubject.of(row.subject),
    link: NoticeLink.of({ path: row.link, label: row.linkLabel }),
    externalLink:
      row.externalUrl !== null && row.externalLabel !== null
        ? NoticeExternalLink.of({
            url: row.externalUrl,
            label: row.externalLabel,
          })
        : null,
    wording: NoticeWording.of({ headline: row.headline, points: row.points }),
    autoResolve: row.autoResolve,
    causeSince: row.causeSince,
    causeEndedAt: row.causeEndedAt,
    createdAt: row.createdAt,
    resolvedAt: row.resolvedAt,
    version: row.version,
  });

@Injectable()
export class DrizzleNoticeRepository implements NoticeRepository {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
  ) {}

  async add(added: Notice): Promise<boolean> {
    return this.context.inTransaction(async () => {
      if (!(await this.inserted(added))) {
        return false;
      }

      await this.events.dispatch(added.pullEvents());

      return true;
    });
  }

  // False when its subject is taken. On conflict takes one named index or all of them, the id's too; a notice about the whole workspace is held to two.
  private async inserted(added: Notice): Promise<boolean> {
    try {
      await this.context.inSavepoint(() =>
        this.context.db.insert(notice).values({
          id: added.id.value,
          workspaceId: added.workspaceId.value,
          teamId: added.teamId?.value ?? null,
          addresseeId: added.addressee?.value ?? null,
          form: added.form,
          subject: added.subject.value,
          link: added.link.path,
          linkLabel: added.link.label,
          externalUrl: added.externalLink?.url ?? null,
          externalLabel: added.externalLink?.label ?? null,
          headline: added.wording.headline,
          points: [...added.wording.points],
          autoResolve: added.autoResolve,
          causeSince: added.causeSince,
          causeEndedAt: added.causeEndedAt,
          createdAt: added.createdAt,
          resolvedAt: added.resolvedAt,
          version: added.version,
        }),
      );

      return true;
    } catch (error) {
      if (
        violates(error, UNIQUE_VIOLATION, 'notice_subject_idx') ||
        violates(error, UNIQUE_VIOLATION, 'notice_workspace_subject_idx')
      ) {
        return false;
      }

      throw error;
    }
  }

  async save(saved: Notice): Promise<void> {
    await this.context.inTransaction(async () => {
      const written = await this.context.db
        .update(notice)
        .set({
          link: saved.link.path,
          linkLabel: saved.link.label,
          externalUrl: saved.externalLink?.url ?? null,
          externalLabel: saved.externalLink?.label ?? null,
          headline: saved.wording.headline,
          points: [...saved.wording.points],
          autoResolve: saved.autoResolve,
          causeSince: saved.causeSince,
          causeEndedAt: saved.causeEndedAt,
          createdAt: saved.createdAt,
          resolvedAt: saved.resolvedAt,
          version: saved.version + 1,
        })
        .where(
          and(eq(notice.id, saved.id.value), eq(notice.version, saved.version)),
        )
        .returning({ id: notice.id });

      if (written.length === 0) {
        throw new NoticeVersionConflictError(saved.id.value);
      }

      await this.events.dispatch(saved.pullEvents());
    });
  }

  async find(id: NoticeId): Promise<Notice | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(notice)
        .where(eq(notice.id, id.value))
        .limit(1),
    );

    return row ? toNotice(row) : null;
  }

  async about(input: {
    readonly workspaceId: WorkspaceId | null;
    readonly teamId: TeamId | null;
    readonly addressee: UserId | null;
    readonly form: NoticeForm;
    readonly subject: NoticeSubject;
  }): Promise<Notice | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(notice)
        .where(
          and(
            input.teamId === null
              ? isNull(notice.teamId)
              : eq(notice.teamId, input.teamId.value),
            input.workspaceId === null
              ? undefined
              : eq(notice.workspaceId, input.workspaceId.value),
            input.addressee === null
              ? isNull(notice.addresseeId)
              : eq(notice.addresseeId, input.addressee.value),
            eq(notice.form, input.form),
            eq(notice.subject, input.subject.value),
          ),
        )
        .limit(1),
    );

    return row ? toNotice(row) : null;
  }

  async aboutWorkspace(workspaceId: WorkspaceId): Promise<Notice[]> {
    const rows = await this.context.db
      .select()
      .from(notice)
      .where(
        and(eq(notice.workspaceId, workspaceId.value), isNull(notice.teamId)),
      );

    return rows.map(toNotice);
  }

  async ofTeam(teamId: TeamId): Promise<Notice[]> {
    const rows = await this.context.db
      .select()
      .from(notice)
      .where(eq(notice.teamId, teamId.value));

    return rows.map(toNotice);
  }

  async openOfTeam(
    teamId: TeamId,
    form: NoticeForm,
  ): Promise<readonly Notice[]> {
    const rows = await this.context.db
      .select()
      .from(notice)
      .where(
        and(
          eq(notice.teamId, teamId.value),
          eq(notice.form, form),
          isNull(notice.resolvedAt),
        ),
      );

    return rows.map(toNotice);
  }

  async remove(removed: Notice): Promise<void> {
    const gone = await this.context.db
      .delete(notice)
      .where(
        and(
          eq(notice.id, removed.id.value),
          eq(notice.version, removed.version),
        ),
      )
      .returning({ id: notice.id });

    if (gone.length === 0) {
      throw new NoticeVersionConflictError(removed.id.value);
    }
  }
}
