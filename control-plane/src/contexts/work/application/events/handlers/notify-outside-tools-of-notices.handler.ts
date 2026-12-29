import type { NoticeFormName } from '@work/application/ports/notices.port';
import type { TeamNoticesPort } from '@work/application/ports/team-notices.port';
import type { NoticeRaised } from '@work/domain/events/notice-raised.event';
import type { NoticeRepository } from '@work/domain/repositories/notice.repository';
import type { NoticeForm } from '@work/domain/value-objects/notice-form';

// Null for one that a person can only act on in Spotlight.
const FORMS: Readonly<Record<NoticeForm, NoticeFormName | null>> = {
  ended: 'ended',
  advice: 'advice',
  pattern: 'pattern',
  asked: null,
  'name-agent': null,
};

export class NotifyOutsideToolsOfNotices {
  constructor(
    private readonly notices: NoticeRepository,
    private readonly outside: TeamNoticesPort,
  ) {}

  async on(event: NoticeRaised): Promise<void> {
    const notice = await this.notices.find(event.noticeId);

    const teamId = notice?.teamId;

    const form = notice && FORMS[notice.form];

    if (!notice?.openToTeam || !teamId || !form) {
      return;
    }

    await this.outside.notify({
      id: notice.id.value,
      workspaceId: notice.workspaceId.value,
      teamId: teamId.value,
      form,
      headline: notice.wording.headline,
      points: notice.wording.points,
      externalLink: notice.externalLink
        ? { url: notice.externalLink.url, label: notice.externalLink.label }
        : null,
    });
  }
}
