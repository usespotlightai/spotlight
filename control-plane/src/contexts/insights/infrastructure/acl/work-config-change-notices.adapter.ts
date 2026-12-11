import type {
  AdvisedOutcome,
  ConfigChangeNoticesPort,
  WorseConfigChangeNotice,
} from '@insights/application/ports/config-change-notices.port';
import type { NoticesPort } from '@work/application/ports/notices.port';

const OPENS_STATION = 'Open the station';

const REVIEWS_PULL_REQUEST = 'Review the pull request';

const subjectOf = (outcome: AdvisedOutcome): string =>
  `config-change-outcome ${outcome.outcomeId.value}`;

export class WorkConfigChangeNotices implements ConfigChangeNoticesPort {
  constructor(private readonly notices: NoticesPort) {}

  adviseWorse(notice: WorseConfigChangeNotice): Promise<void> {
    const pullRequest = notice.pullRequest?.value ?? null;

    return this.notices.create({
      workspaceId: notice.workspaceId,
      teamId: notice.teamId,
      addressee: null,
      autoResolve: false,
      form: 'advice',
      subject: subjectOf(notice),
      link: `lines/${notice.lineId.value}/stations/${notice.stationId.value}`,
      linkLabel: OPENS_STATION,
      externalLink:
        pullRequest !== null && this.notices.allowsExternalLink(pullRequest)
          ? { url: pullRequest, label: REVIEWS_PULL_REQUEST }
          : null,
      headline: notice.headline,
      points: notice.points,
    });
  }

  resolveWorse(outcome: AdvisedOutcome): Promise<void> {
    return this.notices.resolve({
      teamId: outcome.teamId,
      form: 'advice',
      subject: subjectOf(outcome),
      endedAt: null,
    });
  }
}
