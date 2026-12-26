import type {
  FixRevertNotice,
  PatternNotice,
  PatternNoticesPort,
  RevertSuggestion,
  SearchedAgainNotice,
  SearchEndNotice,
} from '@maintenance/application/ports/pattern-notices.port';
import type { SearchAgain } from '@maintenance/domain/events/pattern-searched-again.event';
import type { SurfacedEvidence } from '@maintenance/domain/events/pattern-surfaced.event';
import { counted } from '@maintenance/domain/services/usage-detectors/finding-text';
import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { UsageDetector } from '@maintenance/domain/value-objects/usage-detector';
import { CHANGE_VERDICT_DAYS } from '@shared-kernel/domain/change-verdict-window';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { NoticesPort } from '@work/application/ports/notices.port';

const DETECTOR_NAMES: Readonly<Record<UsageDetector, string>> = {
  'cost-outlier': 'Cost outlier',
  'context-pressure': 'Context pressure',
  'unused-skill': 'Unused skill or tool',
  'hand-off-bounce': 'Hand-off bounce',
  'checks-after-hand-over': 'Checks fail after hand-over',
  'needless-ask': 'Needless ask',
  'failing-tool-call': 'Failing tool call',
  'retry-loop': 'Retry loop',
  'ineffective-memory': 'Memory with no effect',
  'slow-setup': 'Slow setup',
  rediscovery: 'Rediscovery',
  'wasted-order': 'Wasted order',
};

const afterOf = (notice: RevertSuggestion): string =>
  notice.sinceTake === true
    ? 'since the station took the change'
    : `in the ${counted(notice.afterDays ?? CHANGE_VERDICT_DAYS, 'day', 'days')} after the merge`;

const beforeOf = (notice: RevertSuggestion): string =>
  `in the ${CHANGE_VERDICT_DAYS} days before ${notice.sinceTake === true ? 'the merge' : 'it'}`;

const COMPARED_ON: Readonly<Record<string, string>> = {
  success: 'how often the station’s runs succeed',
  'judged-claim': 'a judge’s mark of the pattern on each run',
};

const comparedOnOf = (mode: string): string =>
  COMPARED_ON[mode] ?? 'the pattern’s own signal';

const day = (at: Date): string => at.toISOString().slice(0, 10);

const againBecause = (why: SearchAgain, endedAt: Date): string =>
  why.kind === 'signal'
    ? `The search that ended on ${day(endedAt)} compared on ${comparedOnOf(why.from)}. Searches now compare on ${comparedOnOf(why.to)}, so its verdict no longer stands.`
    : `Since the search that ended on ${day(endedAt)}, the pattern showed on ${counted(why.since, 'new task', 'new tasks')} at the station, against ${counted(why.seen, 'task', 'tasks')} that search saw.`;

const subjectOf = (patternId: PatternId): string =>
  `pattern ${patternId.value}`;

const revertSubjectOf = (patternId: PatternId, revertedAt: Date): string =>
  `${subjectOf(patternId)} fix reverted ${revertedAt.toISOString()}`;

const headlineOf = (notice: PatternNotice): string =>
  notice.evidence.source === 'corrections'
    ? `The agents keep being corrected for the same thing: ${notice.summary}`
    : (notice.evidence.headline ??
      `The runs show a usage pattern: ${notice.summary}`);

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
      cameBackAt: notice.toTeam ? notice.at : null,
    });
  }

  // One notice for each search that ended, apart from the notice of the pattern, which resolves itself once the pattern settles: it is filed, held, dismissed or withdrawn, or the team resolved it. A person resolves this one once read.
  searchEnded(notice: SearchEndNotice): Promise<void> {
    return this.notices.create({
      workspaceId: notice.workspaceId,
      teamId: notice.teamId,
      addressee: null,
      form: 'pattern',
      subject: `${subjectOf(notice.patternId)} search ended ${notice.at.toISOString()}`,
      link: `insights?tab=patterns&pattern=${notice.patternId.value}`,
      linkLabel: 'Open the pattern',
      externalLink: null,
      headline: `The search of ${notice.stationName === null ? 'a station' : `the ${notice.stationName} station`} for a pattern ended without a config change`,
      points: [
        notice.reason,
        'Nothing fixes the pattern now. Change the station config by hand if it needs a fix, then dismiss the pattern.',
      ],
      autoResolve: false,
    });
  }

  // One notice for each search again, as for an ended search. A person resolves it once read.
  searchedAgain(notice: SearchedAgainNotice): Promise<void> {
    return this.notices.create({
      workspaceId: notice.workspaceId,
      teamId: notice.teamId,
      addressee: null,
      form: 'pattern',
      subject: `${subjectOf(notice.patternId)} searched again ${notice.at.toISOString()}`,
      link: `insights?tab=patterns&pattern=${notice.patternId.value}`,
      linkLabel: 'Open the pattern',
      externalLink: null,
      headline: `Spotlight searches ${notice.stationName === null ? 'a station' : `the ${notice.stationName} station`} again for a pattern left to the team`,
      points: [
        againBecause(notice.why, notice.endedAt),
        'Dismiss the pattern to stop it, or let the search run: its result comes as usual.',
      ],
      autoResolve: false,
    });
  }

  // One notice for each revert of a fix, as for an ended search. A person resolves it once read, and Spotlight does once the pattern no longer waits because of it.
  fixReverted(notice: FixRevertNotice): Promise<void> {
    const number = notice.revertedBy?.number ?? null;
    const url = notice.revertedBy?.value ?? null;

    return this.notices.create({
      workspaceId: notice.workspaceId,
      teamId: notice.teamId,
      addressee: null,
      form: 'pattern',
      subject: revertSubjectOf(notice.patternId, notice.at),
      link: `insights?tab=patterns&pattern=${notice.patternId.value}`,
      linkLabel: 'Open the pattern',
      externalLink:
        url !== null && this.notices.allowsExternalLink(url)
          ? { url, label: 'Open the revert' }
          : null,
      headline:
        url === null
          ? 'The config change was undone'
          : `The fix was reverted${number === null ? '' : ` in #${number}`}`,
      points: [
        notice.reason ?? 'The revert does not say why.',
        'The pattern waits for the team again. File a new task, or dismiss the pattern.',
      ],
      autoResolve: false,
    });
  }

  revertPassed(
    patternId: PatternId,
    teamId: TeamId,
    revertedAt: Date,
  ): Promise<void> {
    return this.notices.resolve({
      teamId,
      form: 'pattern',
      subject: revertSubjectOf(patternId, revertedAt),
      endedAt: null,
    });
  }

  revertSuggested(notice: RevertSuggestion): Promise<void> {
    const url = notice.pullRequest.value;
    const number = notice.pullRequest.number;

    return this.notices.create({
      workspaceId: notice.workspaceId,
      teamId: notice.teamId,
      addressee: null,
      form: 'pattern',
      subject: `${subjectOf(notice.patternId)} change worse ${url}`,
      link: `insights?tab=patterns&pattern=${notice.patternId.value}`,
      linkLabel: 'Open the pattern',
      externalLink: this.notices.allowsExternalLink(url)
        ? { url, label: 'Open the config change' }
        : null,
      headline: `The config change${number === null ? '' : ` in #${number}`} looks worse: consider reverting it`,
      points: [
        notice.counts === 'station-outcome'
          ? `Insights measured the station worse after the merge: ${notice.after}, against ${notice.before} before it. Spotlight cannot count this pattern on each run, as with a removed skill, so it used Insights' outcome of the change instead.`
          : notice.counts === 'station-corrections'
            ? `Corrected runs at the station: ${notice.after} ${afterOf(notice)}, against ${notice.before} ${beforeOf(notice)}. Spotlight cannot count this pattern on each run, as with a removed skill, so it watched the station's corrections instead. Another change at the station in those weeks may explain the rise: check before you revert it.`
            : `The pattern came back ${notice.after} ${afterOf(notice)}, against ${notice.before} ${beforeOf(notice)}.`,
        'Spotlight opens a pull request that reverts a change it proposed, and never merges it by itself.',
        'Once reverted, the station does not try this config again against the same live config.',
      ],
      autoResolve: false,
    });
  }

  settled(patternId: PatternId, teamId: TeamId, at: Date): Promise<void> {
    return this.notices.resolve({
      teamId,
      form: 'pattern',
      subject: subjectOf(patternId),
      endedAt: at,
    });
  }
}
