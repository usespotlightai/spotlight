import type {
  SearchNotice,
  SearchNoticesPort,
  StationNotice,
  StationNoticeKey,
} from '@replays/application/ports/search-notices.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type {
  NoticeContent,
  NoticesPort,
} from '@work/application/ports/notices.port';

const OPENS_STATION = 'Open the station';

const REVIEWS_PULL_REQUEST = 'Review the pull request';

const subjectOf = (key: StationNoticeKey): string =>
  `station-search ${key.stationId.value} ${key.about}`;

const adviceOf = (notice: StationNotice): NoticeContent => ({
  workspaceId: notice.workspaceId,
  teamId: notice.teamId,
  addressee: null,
  form: 'advice',
  subject: subjectOf(notice),
  link: `lines/${notice.lineId.value}/stations/${notice.stationId.value}`,
  linkLabel: OPENS_STATION,
  externalLink: null,
  headline: notice.headline,
  points: notice.points,
});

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
      ...adviceOf(notice),
      autoResolve: false,
    });
  }

  adviseUntilEnded(notice: StationNotice, since: Date): Promise<void> {
    return this.notices.create({
      ...adviceOf(notice),
      autoResolve: true,
      cameBackAt: since,
    });
  }

  endAdvice(key: StationNoticeKey, at: Date): Promise<void> {
    return this.notices.resolve({
      teamId: key.teamId,
      form: 'advice',
      subject: subjectOf(key),
      endedAt: at,
    });
  }
}
