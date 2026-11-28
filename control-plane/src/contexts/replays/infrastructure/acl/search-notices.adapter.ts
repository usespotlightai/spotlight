import type {
  SearchNotice,
  SearchNoticesPort,
  StationNotice,
} from '@replays/application/ports/search-notices.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { NoticesPort } from '@work/application/ports/notices.port';

const OPENS_STATION = 'Open the station';

const REVIEWS_PULL_REQUEST = 'Review the pull request';

export class SearchNotices implements SearchNoticesPort {
  constructor(private readonly notices: NoticesPort) {}

  notify(notice: SearchNotice): Promise<void> {
    return this.notices.create({
      workspaceId: notice.workspaceId,
      teamId: notice.teamId,
      addressee: notice.addressee,
      autoResolve: false,
      form: 'ended',
      subject: `replay-search ${notice.searchId.value} ${notice.about}`,
      link: `lines/${notice.lineId.value}/stations/${notice.stationId.value}`,
      linkLabel: OPENS_STATION,
      externalLink:
        nonEmpty(notice.pullRequest) &&
        this.notices.allowsExternalLink(notice.pullRequest)
          ? { url: notice.pullRequest, label: REVIEWS_PULL_REQUEST }
          : null,
      headline: notice.headline,
      points: notice.points,
    });
  }

  advise(notice: StationNotice): Promise<void> {
    return this.notices.create({
      workspaceId: notice.workspaceId,
      teamId: notice.teamId,
      addressee: null,
      autoResolve: false,
      form: 'advice',
      subject: `station-search ${notice.stationId.value} ${notice.about}`,
      link: `lines/${notice.lineId.value}/stations/${notice.stationId.value}`,
      linkLabel: OPENS_STATION,
      externalLink: null,
      headline: notice.headline,
      points: notice.points,
    });
  }
}
