import type {
  PatternNotice,
  PatternNoticesPort,
} from '@maintenance/application/ports/pattern-notices.port';
import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { NoticesPort } from '@work/application/ports/notices.port';

const subjectOf = (patternId: PatternId): string =>
  `correction-pattern ${patternId.value}`;

const counted = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`;

export class PatternNotices implements PatternNoticesPort {
  constructor(private readonly notices: NoticesPort) {}

  surfaced(notice: PatternNotice): Promise<void> {
    return this.notices.create({
      workspaceId: notice.workspaceId,
      teamId: notice.teamId,
      addressee: null,
      form: 'pattern',
      subject: subjectOf(notice.patternId),
      link: `lines/${notice.lineId.value}/patterns/${notice.patternId.value}`,
      linkLabel: 'See the corrections',
      externalLink: null,
      headline: `People keep correcting the agents for the same thing: ${notice.summary}`,
      points: [
        counted(notice.corrections, 'correction', 'corrections'),
        counted(notice.tasks, 'task', 'tasks'),
      ],
      autoResolve: true,
    });
  }

  settled(patternId: PatternId, teamId: TeamId): Promise<void> {
    return this.notices.resolve({
      teamId,
      form: 'pattern',
      subject: subjectOf(patternId),
    });
  }
}
