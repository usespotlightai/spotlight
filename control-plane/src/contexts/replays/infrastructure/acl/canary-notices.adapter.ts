import type {
  CanaryNotice,
  CanaryNoticesPort,
} from '@replays/application/ports/canary-notices.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { NoticesPort } from '@work/application/ports/notices.port';

export class CanaryNotices implements CanaryNoticesPort {
  constructor(private readonly notices: NoticesPort) {}

  notify(notice: CanaryNotice): Promise<void> {
    return this.notices.create({
      workspaceId: notice.workspaceId,
      teamId: notice.teamId,
      addressee: null,
      autoResolve: false,
      form: 'ended',
      subject:
        notice.on === 'start'
          ? `canary ${notice.canaryId.value} started`
          : `canary ${notice.canaryId.value}`,
      link: `lines/${notice.lineId.value}/stations/${notice.stationId.value}`,
      linkLabel: 'Open the station',
      externalLink:
        nonEmpty(notice.pullRequest) &&
        this.notices.allowsExternalLink(notice.pullRequest)
          ? { url: notice.pullRequest, label: 'Review the pull request' }
          : null,
      headline: notice.headline,
      points: notice.points,
    });
  }
}
