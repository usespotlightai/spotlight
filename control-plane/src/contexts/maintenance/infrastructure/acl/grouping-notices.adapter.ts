import type {
  GroupingHeldNotice,
  GroupingNoticesPort,
} from '@maintenance/application/ports/grouping-notices.port';
import { GROUPING_CAP_PER_LINE_USD } from '@maintenance/domain/aggregates/grouping-spend.aggregate';
import { counted } from '@maintenance/domain/services/usage-detectors/finding-text';
import type { NoticesPort } from '@work/application/ports/notices.port';

const usd = (amount: number): string => `${amount.toFixed(2)} USD`;

export class GroupingNotices implements GroupingNoticesPort {
  constructor(private readonly notices: NoticesPort) {}

  // One notice a month: its subject names the month. A person resolves it once read.
  held(notice: GroupingHeldNotice): Promise<void> {
    const until = notice.until.toISOString().slice(0, 10);

    return this.notices.create({
      workspaceId: notice.workspaceId,
      teamId: notice.teamId,
      addressee: null,
      form: 'advice',
      subject: `correction grouping held ${notice.month}`,
      link: 'insights?tab=patterns',
      linkLabel: 'Open the patterns',
      externalLink: null,
      headline: `Corrections wait until ${until} to be grouped into patterns: the team spent its grouping cap for ${notice.month}`,
      points: [
        `Grouping the team’s corrections cost ${usd(notice.spentUsd)} this month, of a ${usd(notice.capUsd)} cap. Corrections on tasks decided after the cap was spent count towards no pattern yet.`,
        `Spotlight groups them by itself from ${until}, when the cap starts again. Nothing is lost meanwhile.`,
        `The cap is ${usd(GROUPING_CAP_PER_LINE_USD)} a month for each line of the team, ${counted(notice.lines, 'line', 'lines')} now. No setting changes it yet, and a line added this month does not release what waits.`,
      ],
      autoResolve: false,
    });
  }
}
