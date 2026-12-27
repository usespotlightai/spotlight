import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type {
  NoticeContent,
  NoticeFormName,
  NoticeOf,
  NoticeResolving,
  NoticesPort,
  WorkspaceNoticeOf,
} from '@work/application/ports/notices.port';
import type { WorkAccess } from '@work/application/services/work-access.service';
import { Notice } from '@work/domain/aggregates/notice.aggregate';
import { NoticeAlreadySentError } from '@work/domain/exceptions/notice-already-sent.error';
import type { NoticeRepository } from '@work/domain/repositories/notice.repository';
import { NoticeExternalLink } from '@work/domain/value-objects/notice-external-link.vo';
import type { NoticeForm } from '@work/domain/value-objects/notice-form';
import { NoticeId } from '@work/domain/value-objects/notice-id.vo';
import { NoticeLink } from '@work/domain/value-objects/notice-link.vo';
import { NoticeSubject } from '@work/domain/value-objects/notice-subject.vo';
import { NoticeWording } from '@work/domain/value-objects/notice-wording.vo';

const cameBackOf = (input: NoticeResolving): Date | null =>
  input.cameBackAt ?? null;

const FORMS: Readonly<Record<NoticeFormName, NoticeForm>> = {
  ended: 'ended',
  advice: 'advice',
  pattern: 'pattern',
  asked: 'asked',
  'name-agent': 'name-agent',
};

export class Notices implements NoticesPort {
  constructor(
    private readonly notices: NoticeRepository,
    private readonly access: WorkAccess,
    private readonly transaction: TransactionPort,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
  ) {}

  async create(input: NoticeOf): Promise<void> {
    return this.added(this.noticeOf(input), cameBackOf(input));
  }

  // A notice about the whole workspace, for its owners and admins: it has no team and no addressee, and its link leads within the workspace.
  async createAboutWorkspace(input: WorkspaceNoticeOf): Promise<void> {
    return this.added(
      this.noticeOf({ ...input, teamId: null, addressee: null }),
      cameBackOf(input),
    );
  }

  resolve(input: {
    teamId: TeamId;
    addressee?: UserId | null;
    form: NoticeFormName;
    subject: string;
    endedAt: Date | null;
  }): Promise<void> {
    return this.resolved(null, input.teamId, input);
  }

  async resolveEach(input: {
    teamId: TeamId;
    form: NoticeFormName;
    over: (subject: string) => boolean;
  }): Promise<void> {
    const open = await this.notices.openOfTeam(input.teamId, FORMS[input.form]);

    for (const { id, subject } of open) {
      if (input.over(subject.value)) {
        await this.transaction.inTransaction(async () => {
          const notice = await this.notices.find(id);
          const resolved = notice?.resolve(this.clock.now(), null);

          if (resolved && resolved !== notice) {
            await this.notices.save(resolved);
          }
        });
      }
    }
  }

  // Resolves the notice about the whole workspace on the subject.
  resolveInWorkspace(input: {
    workspaceId: WorkspaceId;
    form: NoticeFormName;
    subject: string;
  }): Promise<void> {
    return this.resolved(input.workspaceId, null, { ...input, endedAt: null });
  }

  private async added(created: Notice, cameBackAt: Date | null): Promise<void> {
    if (!(await this.deliverable(created))) {
      return;
    }

    return this.transaction.inTransaction(async () => {
      const stored =
        (await this.storedLike(created)) ??
        (await this.storedMeanwhile(created));

      if (!stored || cameBackAt === null) {
        return;
      }

      const back = stored.cameBack({
        link: created.link,
        externalLink: created.externalLink,
        wording: created.wording,
        autoResolve: created.autoResolve,
        cameBackAt,
        at: created.createdAt,
      });

      if (back !== stored) {
        await this.notices.save(back);
      }
    });
  }

  // Adds the notice. Null once it is added, else the one on its subject that was stored since this looked.
  private async storedMeanwhile(created: Notice): Promise<Notice | null> {
    if (await this.notices.add(created)) {
      return null;
    }

    const stored = await this.storedLike(created);

    if (!stored) {
      throw new NoticeAlreadySentError(created.subject.value);
    }

    return stored;
  }

  private resolved(
    workspaceId: WorkspaceId | null,
    teamId: TeamId | null,
    input: {
      readonly addressee?: UserId | null;
      readonly form: NoticeFormName;
      readonly subject: string;
      readonly endedAt: Date | null;
    },
  ): Promise<void> {
    return this.transaction.inTransaction(async () => {
      const notice = await this.notices.about({
        workspaceId,
        teamId,
        addressee: input.addressee ?? null,
        form: FORMS[input.form],
        subject: NoticeSubject.of(input.subject),
      });

      if (!notice) {
        return;
      }

      const resolved = notice.resolve(this.clock.now(), input.endedAt);

      if (resolved !== notice) {
        await this.notices.save(resolved);
      }
    });
  }

  private noticeOf(
    input: Omit<NoticeContent, 'teamId'> & {
      readonly teamId: TeamId | null;
    } & NoticeResolving,
  ): Notice {
    return Notice.create({
      id: NoticeId.of(this.ids.generate()),
      workspaceId: input.workspaceId,
      teamId: input.teamId,
      addressee: input.addressee,
      form: FORMS[input.form],
      subject: NoticeSubject.of(input.subject),
      link: NoticeLink.of({ path: input.link, label: input.linkLabel }),
      externalLink: input.externalLink
        ? NoticeExternalLink.of(input.externalLink)
        : null,
      wording: NoticeWording.fitting({
        headline: input.headline,
        points: input.points,
      }),
      autoResolve: input.autoResolve,
      causeSince: cameBackOf(input),
      at: this.clock.now(),
    });
  }

  private async deliverable(notice: Notice): Promise<boolean> {
    const { teamId, addressee } = notice;

    return Notice.deliverable({
      aboutWorkspace: teamId === null,
      teamExists:
        teamId !== null && (await this.access.membersOf(teamId)) !== null,
      addressee,
      addresseeSeesTeam:
        teamId !== null && addressee !== null
          ? await this.access.seesTeam(teamId, addressee)
          : false,
    });
  }

  private storedLike(notice: Notice): Promise<Notice | null> {
    return this.notices.about({
      workspaceId: notice.teamId === null ? notice.workspaceId : null,
      teamId: notice.teamId,
      addressee: notice.addressee,
      form: notice.form,
      subject: notice.subject,
    });
  }

  allowsExternalLink(url: string): boolean {
    return NoticeExternalLink.allows(url);
  }

  // The notices about a workspace that is gone. Its team notices go with its teams.
  async deleteForWorkspace(workspaceId: WorkspaceId): Promise<void> {
    for (const notice of await this.notices.aboutWorkspace(workspaceId)) {
      await this.notices.remove(notice);
    }
  }

  async deleteForTeam(teamId: TeamId): Promise<void> {
    for (const notice of await this.notices.ofTeam(teamId)) {
      await this.notices.remove(notice);
    }
  }
}
