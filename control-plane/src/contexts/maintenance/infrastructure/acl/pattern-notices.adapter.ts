import type {
  PatternNotice,
  PatternNoticesPort,
} from '@maintenance/application/ports/pattern-notices.port';
import type { SurfacedEvidence } from '@maintenance/domain/events/pattern-surfaced.event';
import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { UsageDetector } from '@maintenance/domain/value-objects/usage-detector';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { NoticesPort } from '@work/application/ports/notices.port';

const DETECTOR_NAMES: Readonly<Record<UsageDetector, string>> = {
  'cost-outlier': 'Cost outlier',
  'context-pressure': 'Context pressure',
  'unused-skill': 'Unused skill or tool',
  'hand-off-bounce': 'Hand-off bounce',
  'checks-after-hand-over': 'Checks fail after hand-over',
  'failing-tool-call': 'Failing tool call',
  'retry-loop': 'Retry loop',
  'ineffective-memory': 'Memory with no effect',
  'slow-setup': 'Slow setup',
  rediscovery: 'Rediscovery',
  'wasted-order': 'Wasted order',
};

const subjectOf = (patternId: PatternId): string =>
  `pattern ${patternId.value}`;

const counted = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`;

const headlineOf = (notice: PatternNotice): string =>
  notice.evidence.source === 'corrections'
    ? `People keep correcting the agents for the same thing: ${notice.summary}`
    : `The runs show a usage pattern: ${notice.summary}`;

const pointsOf = (evidence: SurfacedEvidence): string[] =>
  evidence.source === 'corrections'
    ? [
        counted(evidence.corrections, 'correction', 'corrections'),
        counted(evidence.tasks, 'task', 'tasks'),
      ]
    : [
        DETECTOR_NAMES[evidence.detector],
        counted(evidence.runs, 'run', 'runs'),
        counted(evidence.tasks, 'task', 'tasks'),
        ...(evidence.proposal === null ? [] : [evidence.proposal]),
      ];

export class PatternNotices implements PatternNoticesPort {
  constructor(private readonly notices: NoticesPort) {}

  surfaced(notice: PatternNotice): Promise<void> {
    return this.notices.create({
      workspaceId: notice.workspaceId,
      teamId: notice.teamId,
      addressee: null,
      form: 'pattern',
      subject: subjectOf(notice.patternId),
      link: `insights?tab=patterns&pattern=${notice.patternId.value}`,
      linkLabel: 'Open the pattern',
      externalLink: null,
      headline: headlineOf(notice),
      points: pointsOf(notice.evidence),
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
