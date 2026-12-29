import type {
  CausesStuckNotice,
  CausesUnreadableNotice,
  GroupingHeldNotice,
  GroupingNoticesPort,
} from '@maintenance/application/ports/grouping-notices.port';
import { GROUPING_CAP_PER_LINE_USD } from '@maintenance/domain/aggregates/grouping-spend.aggregate';
import { counted } from '@maintenance/domain/services/usage-detectors/finding-text';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { NoticesPort } from '@work/application/ports/notices.port';

const CAUSES_UNREADABLE = 'outside causes unreadable';

const CAUSES_STUCK = 'outside causes stuck';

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

  causesUnreadable(notice: CausesUnreadableNotice): Promise<void> {
    return this.notices.create({
      workspaceId: notice.workspaceId,
      teamId: notice.teamId,
      addressee: null,
      form: 'advice',
      subject: CAUSES_UNREADABLE,
      link: 'insights?tab=patterns',
      linkLabel: 'Open the patterns',
      externalLink: null,
      headline:
        'Spotlight can’t read some of the team’s repositories on GitHub, so send-backs after the base moved count against the agent.',
      points: [
        'Check that the Spotlight GitHub App is installed with access to all of the team’s repositories. This notice resolves once Spotlight has read each of them again. Resolve it yourself if one no longer exists.',
      ],
      autoResolve: false,
      cameBackAt: notice.refusedAt,
    });
  }

  causesReadable(teamId: TeamId, at: Date | null): Promise<void> {
    return this.notices.resolve({
      teamId,
      form: 'advice',
      subject: CAUSES_UNREADABLE,
      endedAt: at,
    });
  }

  causesStuck(notice: CausesStuckNotice): Promise<void> {
    return this.notices.create({
      workspaceId: notice.workspaceId,
      teamId: notice.teamId,
      addressee: null,
      form: 'advice',
      subject: CAUSES_STUCK,
      link: 'insights?tab=patterns',
      linkLabel: 'Open the patterns',
      externalLink: null,
      headline:
        'Spotlight can’t read some send-backs, because a pattern stored for them is inconsistent.',
      points: [
        'Spotlight tries again every ten minutes. This notice resolves once it can read them.',
      ],
      autoResolve: true,
      cameBackAt: null,
    });
  }

  causesUnstuck(teamId: TeamId): Promise<void> {
    return this.notices.resolve({
      teamId,
      form: 'advice',
      subject: CAUSES_STUCK,
      endedAt: null,
    });
  }
}
