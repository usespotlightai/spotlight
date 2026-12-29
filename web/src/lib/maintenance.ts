import type {
  AddressedCorrectionsResponseDto,
  CorrectionRateChangeResponseDto,
  CorrectionResponseDto,
  FilePatternRequestDto,
  FixProofResponseDto,
  GroupingSpendResponseDto,
  LineMaintenanceResponseDto,
  PatternFromCorrectionsDetailResponseDto,
  PatternFromCorrectionsResponseDto,
  PatternFromUsageDetailResponseDto,
  PatternFromUsageResponseDto,
  PatternTaskDraftResponseDto,
  UsageDetector,
  UsageFindingResponseDto,
  TaskCorrectionResponseDto,
} from '@/lib/api';
import { formatDate } from '@/lib/date-format';
import { t } from '@/lib/i18n';
import {
  DEFAULT_PERIOD,
  insightsPath,
  patternOf,
  viewOf,
} from '@/lib/insights';
import { listOf } from '@/lib/list-format';
import type { NestedHeading } from '@/lib/nested-table';
import { nonEmpty } from '@/lib/non-empty';
import { taskPath } from '@/lib/task';

export type LineMaintenance = LineMaintenanceResponseDto;

export type Pattern =
  | PatternFromCorrectionsResponseDto
  | PatternFromUsageResponseDto;

export type PatternDetail =
  | PatternFromCorrectionsDetailResponseDto
  | PatternFromUsageDetailResponseDto;

export type Correction = CorrectionResponseDto;

export type UsageFinding = UsageFindingResponseDto;

export type UsageExample = UsageFinding['examples'][number];

export type FindingProse = NonNullable<UsageFinding['prose']>;

export type FindingPart = FindingProse['paragraphs'][number][number];

export type FindingShare = NonNullable<FindingProse['share']>;

export const quotesOutput = (finding: UsageFinding): boolean =>
  finding.examples.some(
    (each) => nonEmpty(each.output) || each.failedTests.length > 0,
  );

type UsageSettling = NonNullable<PatternFromUsageResponseDto['settling']>;

export type PatternDecision = 'file' | 'dismiss';

export type PatternTaskDraft = PatternTaskDraftResponseDto;

export type AddressedCorrections = AddressedCorrectionsResponseDto;

export type PatternTaskEdit = FilePatternRequestDto;

export const filesTask = (pattern: Pattern): boolean =>
  pattern.filesTo === 'task';

export const patternPath = (
  slug: string,
  teamId: string,
  patternId: string,
): string =>
  insightsPath(slug, teamId, {
    tab: 'patterns',
    period: DEFAULT_PERIOD,
    filter: { pattern: patternId },
    page: 1,
  });

export const PATTERN_PANEL_SLOT = 'pattern-panel';

export const patternIdOfLink = (link: string): string | null => {
  const [path, query] = link.replace(/^\/+/, '').split('?');

  return path === 'insights'
    ? patternOf(viewOf(new URLSearchParams(query)))
    : null;
};

const correctionCount = (count: number): string =>
  t('maintenance.maintenance.correctionCount', { count });

const runCount = (count: number): string =>
  t('maintenance.maintenance.runCount', { count });

const taskCount = (count: number): string =>
  t('maintenance.maintenance.taskCount', { count });

export const seenOf = (pattern: Pattern): string =>
  t('maintenance.maintenance.seenOnTasks', {
    seen:
      pattern.source === 'usage'
        ? runCount(pattern.seen)
        : correctionCount(pattern.seen),
    tasks: taskCount(pattern.tasks),
  });

const DETECTORS: Record<UsageDetector, string> = {
  'cost-outlier': t('maintenance.maintenance.detector.costOutlier'),
  'unused-skill': t('maintenance.maintenance.detector.unusedSkill'),
  'context-pressure': t('maintenance.maintenance.detector.contextPressure'),
  'hand-off-bounce': t('maintenance.maintenance.detector.handOffBounce'),
  'checks-after-hand-over': t(
    'maintenance.maintenance.detector.checksAfterHandOver',
  ),
  'needless-ask': t('maintenance.maintenance.detector.needlessAsk'),
  'failing-tool-call': t('maintenance.maintenance.detector.failingToolCall'),
  'ineffective-memory': t('maintenance.maintenance.detector.ineffectiveMemory'),
  'retry-loop': t('maintenance.maintenance.detector.retryLoop'),
  'slow-setup': t('maintenance.maintenance.detector.slowSetup'),
  rediscovery: t('maintenance.maintenance.detector.rediscovery'),
  'wasted-order': t('maintenance.maintenance.detector.wastedOrder'),
};

export const foundByOf = (pattern: Pattern): string =>
  pattern.source === 'usage'
    ? t('maintenance.maintenance.foundByDetector', {
        detector: DETECTORS[pattern.detector],
      })
    : t('maintenance.maintenance.foundByCorrections');

const STATES: Record<Pattern['state'], string> = {
  watching: t('maintenance.maintenance.state.watching'),
  surfaced: t('maintenance.maintenance.state.surfaced'),
  filed: t('maintenance.maintenance.state.filed'),
  fixing: t('maintenance.maintenance.state.fixing'),
  resolved: t('maintenance.maintenance.state.resolved'),
  dismissed: t('maintenance.maintenance.state.dismissed'),
};

const dayOf = (at: string): string =>
  formatDate(new Date(at), { month: 'short', day: 'numeric' });

const fixedOf = (pattern: Pattern): string =>
  pattern.route?.kind === 'team'
    ? t('maintenance.maintenance.shownToTeam')
    : t('maintenance.maintenance.fixed');

const settlingOf = (pattern: Pattern, settling: UsageSettling): string => {
  const fixed = fixedOf(pattern);

  if (settling.window === 'time') {
    const settles = t('maintenance.maintenance.settling.settlesOn', {
      fixed,
      settlesAt: dayOf(settling.settlesAt),
    });

    return settling.runs === 0
      ? settles
      : t('maintenance.maintenance.settling.seenAgain', {
          settles,
          runs: runCount(settling.runs),
          tasks: taskCount(settling.tasks),
        });
  }

  const ran = { fixed, runs: settling.runs, count: settling.needs };

  if (
    pattern.route?.kind === 'team' &&
    (settling.waitingFor === 'runs' ||
      settling.waitingFor === 'runs-on-new-config')
  ) {
    return settling.runs === 0
      ? t('maintenance.maintenance.settling.waitingForRuns', { fixed })
      : t('maintenance.maintenance.settling.runsSinceThen', ran);
  }

  switch (settling.waitingFor) {
    case 'runs-on-new-config':
      return settling.runs === 0
        ? t('maintenance.maintenance.settling.waitingForNewConfig', { fixed })
        : t('maintenance.maintenance.settling.runsOnNewConfig', ran);
    case 'runs':
      return t('maintenance.maintenance.settling.runsSinceFix', ran);
    case 'another-task':
      return t('maintenance.maintenance.settling.waitingForAnotherTask', {
        fixed,
      });
    case 'time':
      return t('maintenance.maintenance.settling.countingRunsFrom', {
        fixed,
        everyRunCountsAt: dayOf(settling.everyRunCountsAt),
      });
  }
};

const IN_MEMORY_REVIEW = t('maintenance.maintenance.inMemoryReview');

const IN_STATION_SEARCH = t('maintenance.maintenance.inStationSearch');

// A station search has it and has changed no config yet: nothing is fixed, so only then has a fixing pattern no date of its fix.
export const isSearched = (pattern: Pattern): boolean =>
  pattern.state === 'fixing' && pattern.fixingSince === null;

// The config pull request its station search opened: the server sends it only while the team has not merged it.
export const searchProposalOf = (
  pattern: Pattern,
): Pattern['searchPullRequest'] => pattern.searchPullRequest;

// The fix changed the station config: until the runs take the new config, the pattern is not fixed.
const CHECKING_CONFIG_FIX = t('maintenance.maintenance.configFixMerged');

export const filesNow = (pattern: Pattern): boolean =>
  pattern.source === 'corrections' && pattern.state === 'watching';

const watchedOf = (pattern: PatternFromCorrectionsResponseDto): string => {
  const { threshold } = pattern;

  return t('maintenance.maintenance.watchingRecent', {
    recentSeen: pattern.recentSeen,
    seen: correctionCount(threshold.seen),
    recentTasks: pattern.recentTasks,
    tasks: taskCount(threshold.tasks),
    count: threshold.withinDays,
  });
};

export const stateOf = (pattern: Pattern): string => {
  const proposal = searchProposalOf(pattern);

  if (proposal !== null) {
    return proposal.number === null
      ? t('maintenance.maintenance.changeProposed')
      : t('maintenance.maintenance.changeProposedInNumber', {
          number: proposal.number,
        });
  }

  // A config change from outside its own search may have fixed it: it names who made it.
  if (pattern.outsideChange !== null) {
    return pattern.outsideChange.says;
  }

  if (pattern.state === 'fixing' && pattern.route?.kind === 'memory-change') {
    return IN_MEMORY_REVIEW;
  }

  if (pattern.state === 'fixing' && pattern.configFix !== null) {
    return CHECKING_CONFIG_FIX;
  }

  if (pattern.source === 'corrections' && pattern.state === 'watching') {
    return watchedOf(pattern);
  }

  if (pattern.source === 'usage' && pattern.settling) {
    return settlingOf(pattern, pattern.settling);
  }

  // Its search's fix has no config pull request yet: it waits for another one, or for the station's file (R11-P1-104).
  if (
    pattern.state === 'fixing' &&
    pattern.route?.kind === 'search' &&
    pattern.searchBlock !== null
  ) {
    return pattern.searchBlock.reason;
  }

  return isSearched(pattern) ? IN_STATION_SEARCH : STATES[pattern.state];
};

export const fixPathOf = (
  slug: string,
  teamId: string,
  pattern: Pattern,
): string | null => {
  const { route } = pattern;

  if (route === null) {
    return null;
  }

  return nonEmpty(route.taskId) ? taskPath(slug, teamId, route.taskId) : null;
};

export const exampleRunAt = (beganAt: string): string =>
  formatDate(new Date(beganAt), {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

export const fixesOf = (pattern: Pattern): string =>
  pattern.source === 'usage'
    ? t('maintenance.maintenance.fixesUsagePattern', {
        pattern: seenOf(pattern),
      })
    : t('maintenance.maintenance.fixesCorrectedMistake', {
        pattern: seenOf(pattern),
      });

const CAUSES: Record<Pattern['type'], string> = {
  codebase: t('maintenance.maintenance.cause.codebase'),
  station: t('maintenance.maintenance.cause.station'),
  process: t('maintenance.maintenance.cause.process'),
  memory: t('maintenance.maintenance.cause.memory'),
};

// A fix that changed the station config shows where the cause was, whatever type the pattern was found as.
export const causeOf = (pattern: Pattern): string =>
  pattern.configFix === null ? CAUSES[pattern.type] : CAUSES.station;

type FiledTo = Exclude<Pattern['filesTo'], 'team'>;

const FILE_LABELS: Record<FiledTo, string> = {
  task: t('maintenance.maintenance.file.task'),
  search: t('maintenance.maintenance.file.search'),
  memory: t('maintenance.maintenance.file.memory'),
  'memory-change': t('maintenance.maintenance.file.memoryChange'),
};

// Null for a pattern about how the team works, which is never filed.
export const fileLabelOf = (pattern: Pattern): string | null => {
  const { filesTo } = pattern;

  if (filesTo === 'team') {
    return null;
  }

  if (searchEndedOf(pattern) !== null) {
    return t('maintenance.maintenance.file.searchAgain');
  }

  return fixRevertedOf(pattern) === null
    ? FILE_LABELS[filesTo]
    : t('maintenance.maintenance.file.newTask');
};

// Why a pattern about a station's config goes to a station search and not to a maintenance task, while it waits for the team to send it there.
const SEARCH_ROUTE = t('maintenance.maintenance.searchRoute');

// A linked pattern says where its link goes instead.
export const searchRouteOf = (pattern: Pattern): string | null =>
  pattern.filesTo === 'search' &&
  pattern.linkRoute === null &&
  (waitsForTeam(pattern) || filesNow(pattern)) &&
  searchEndedOf(pattern) === null
    ? SEARCH_ROUTE
    : null;

// Why the last station search of a waiting pattern ended without a config change, or that the station did not take its change in time, or null. Searching again with nothing changed is likely to end the same way.
// A search Spotlight retries or sends to a canary names its own next step in its reason, so only one left to the team asks for a change by hand.
export const searchEndedOf = (pattern: Pattern): string | null => {
  const end = pattern.state === 'surfaced' ? pattern.searchEnd : null;

  if (end === null) {
    return null;
  }

  if (end.waitsFor === 'apply') {
    return t('maintenance.maintenance.searchEnd.apply', {
      reason: end.reason,
    });
  }

  if (end.waitsFor === 'applied') {
    return t('maintenance.maintenance.searchEnd.applied', {
      reason: end.reason,
    });
  }

  const said = t('maintenance.maintenance.searchEnd.noConfigChange', {
    reason: end.reason,
  });

  return end.waitsFor === 'team'
    ? t('maintenance.maintenance.searchEnd.team', { said })
    : said;
};

export type SearchHandOver = NonNullable<
  NonNullable<Pattern['searchEnd']>['handOver']
>;

// The best candidate the last search left to the team, which they may open as a config pull request, or null.
export const searchHandOverOf = (pattern: Pattern): SearchHandOver | null =>
  pattern.state === 'surfaced' ? (pattern.searchEnd?.handOver ?? null) : null;

type ConfigFixPart = NonNullable<
  NonNullable<Pattern['configFix']>['unappliedParts']
>[number];

const configFixPartOf = (part: ConfigFixPart): string => {
  switch (part.kind) {
    case 'skill':
      return part.key === null
        ? t('maintenance.maintenance.configFixPart.changedSkill')
        : t('maintenance.maintenance.configFixPart.namedSkill', {
            name: part.key,
          });
    case 'prompt':
      return t('maintenance.maintenance.configFixPart.prompt');
    case 'settings':
      return t('maintenance.maintenance.configFixPart.settings');
  }
};

// What the runs still use from before the fix: the parts of the config it changed, or, for a fix merged before Spotlight kept its files, the config as a whole.
const stillUsedOf = (parts: readonly ConfigFixPart[] | null): string =>
  parts !== null && parts.length > 0
    ? t('maintenance.maintenance.partsBeforeFix', {
        parts: listOf(parts.map(configFixPartOf)),
      })
    : t('maintenance.maintenance.configBeforeFix');

// Why a waiting pattern came back after its fix merged: the fix changed the station config files, but the runs of the station did not take the new config. Or null.
export const configFixUnappliedOf = (pattern: Pattern): string | null => {
  const fix = pattern.configFix;

  return pattern.state === 'surfaced' &&
    fix !== null &&
    fix.unappliedAt !== null
    ? t('maintenance.maintenance.configFixUnapplied', {
        mergedAt: dayOf(fix.mergedAt),
        unappliedParts: stillUsedOf(fix.unappliedParts),
      })
    : null;
};

export type FixRevert = NonNullable<Pattern['fixRevert']>;

export type FixLandedAgain = NonNullable<PatternDetail['fixLandedAgain']>;

// How a person reverted the merged fix of a waiting pattern's task, or null. The fix failed, so the team decides what to do now.
export const fixRevertedOf = (pattern: Pattern): FixRevert | null =>
  pattern.state === 'surfaced' ? pattern.fixRevert : null;

// The words after the links of a reverted fix ("The fix in #155 was reverted in #162."): why, and what the team can do. A new task must not make the reverted change again.
export const fixRevertTailOf = (revert: FixRevert): string =>
  revert.reason === null
    ? t('maintenance.maintenance.revertReasonUnknown')
    : t('maintenance.maintenance.revertReason', {
        reason: revert.reason,
      });

// The last search or fix of a waiting pattern failed, or its merged fix did not reach the runs: filing it the same way again is likely to fail the same way, so the team decides first.
export const failedFixOf = (pattern: Pattern): boolean =>
  searchEndedOf(pattern) !== null ||
  fixRevertedOf(pattern) !== null ||
  configFixUnappliedOf(pattern) !== null;

export const waitsForTeam = (pattern: Pattern): boolean =>
  pattern.state === 'surfaced';

// A pattern about how the team works has nothing to file: it settles from when it surfaces, and the team can still dismiss it.
export const settlesByItself = (pattern: Pattern): boolean =>
  pattern.state === 'fixing' && pattern.route?.kind === 'team';

const SOURCES: Record<Correction['source'], string> = {
  message: t('maintenance.maintenance.source.message'),
  'sent-back': t('maintenance.maintenance.source.sentBack'),
  held: t('maintenance.maintenance.source.held'),
  'review-comment': t('maintenance.maintenance.source.reviewComment'),
  push: t('maintenance.maintenance.source.push'),
  revert: t('maintenance.maintenance.source.revert'),
  'agent-review': t('maintenance.maintenance.source.agentReview'),
};

export const sourceOf = (correction: Pick<Correction, 'source'>): string =>
  SOURCES[correction.source];

const linesOf = (correction: Correction): string => {
  if (correction.lineStart === null) {
    return '';
  }

  return correction.lineEnd === null ||
    correction.lineEnd === correction.lineStart
    ? `:${correction.lineStart}`
    : `:${correction.lineStart}-${correction.lineEnd}`;
};

export const placeOf = (correction: Correction): string | null =>
  correction.path === null
    ? correction.repository
    : `${correction.path}${linesOf(correction)}`;

const CHECKS: Record<NonNullable<Correction['checked']>, string> = {
  caught: t('maintenance.maintenance.check.caught'),
  missed: t('maintenance.maintenance.check.missed'),
  'too-wide': t('maintenance.maintenance.check.tooWide'),
  'not-checkable': t('maintenance.maintenance.check.notCheckable'),
};

export const checkOf = (correction: Correction): string | null =>
  correction.checked === null ? null : CHECKS[correction.checked];

export const correctedOn = dayOf;

type CorrectionRateChange = CorrectionRateChangeResponseDto;

const NOTHING_BEFORE = t('maintenance.maintenance.noEarlierRuns');

// Only the rates: whether a change made the station better or worse is Insights' verdict.
const comparedWithBefore = ({ before }: CorrectionRateChange): string =>
  before === null
    ? NOTHING_BEFORE
    : t('maintenance.maintenance.perRunBefore', {
        before: before.toFixed(2),
      });

export const rateChangeOf = (
  change: CorrectionRateChange,
): { value: string; detail: string } => ({
  value:
    change.after === null
      ? t('maintenance.maintenance.noRuns')
      : change.after.toFixed(2),
  detail: comparedWithBefore(change),
});

export const fixOf = (pattern: Pattern): string | null => {
  if (pattern.source !== 'corrections' || pattern.fix === null) {
    return null;
  }

  const since =
    pattern.fix.after === null
      ? t('maintenance.maintenance.noRunsYet')
      : t('maintenance.maintenance.perRunSince', {
          after: pattern.fix.after.toFixed(2),
        });

  return t('maintenance.maintenance.rateSinceFix', {
    since,
    before: comparedWithBefore(pattern.fix),
  });
};

// The before/after verdict or harm watch on its search's merged change: while due, and what it found once it ended, so that one no run tried does not vanish.
export const changeVerdictOf = (pattern: Pattern): string | null => {
  const ended = pattern.changeVerdict;

  if (ended !== null) {
    return t('maintenance.maintenance.verdictEnded', {
      says: ended.says,
      endedAt: dayOf(ended.endedAt),
    });
  }

  const wait = pattern.verdictWait;

  return wait === null
    ? null
    : t('maintenance.maintenance.verdictDueBy', {
        says: wait.says,
        verdictBy: dayOf(wait.verdictBy),
      });
};

export const historyCheckOf = (pattern: Pattern): string | null => {
  if (pattern.source !== 'corrections' || pattern.historyCheck === null) {
    return null;
  }

  const { caught, missed, tooWide, notCheckable } = pattern.historyCheck;

  if (caught + missed + tooWide === 0) {
    return notCheckable === 0
      ? t('maintenance.maintenance.noneChecked')
      : t('maintenance.maintenance.noneCheckedNotCheckable', {
          notCheckable,
        });
  }

  const checked = t('maintenance.maintenance.checkResult', {
    caught,
    missed,
    tooWide,
  });

  return notCheckable === 0
    ? checked
    : t('maintenance.maintenance.checkResultNotCheckable', {
        checked,
        notCheckable,
      });
};

// Corrections no run could take, which the rate leaves out; null when there are none.
export const withoutRunOf = (
  line: Pick<LineMaintenance, 'withoutRun'>,
): string | null =>
  line.withoutRun === 0
    ? null
    : t('maintenance.maintenance.notLinkedToRun', {
        withoutRun: line.withoutRun,
      });

export const closedOf = (line: LineMaintenance): string =>
  t('maintenance.maintenance.closedUnmerged', {
    closed: line.measures.closed,
  });

export type GroupingSpend = GroupingSpendResponseDto;

export const spendOf = (spend: GroupingSpend): string =>
  `$${spend.spentUsd.toFixed(2)}`;

export const capOf = (spend: GroupingSpend): string =>
  `$${spend.capUsd.toFixed(2)}`;

export const NO_PATTERNS = t('maintenance.maintenance.noPatterns');

const NEEDS_STATION = t('maintenance.maintenance.filingBlock.noStation');

export const MAINTENANCE_STATION_SETTING = t(
  'maintenance.maintenance.stationSetting',
);

// A refused search is not offered: the pattern's waiting reason says why.
type FilingBlock = Exclude<
  NonNullable<PatternDetail['filingBlock']>,
  'search-refused'
>;

const FILING_BLOCKS: Record<FilingBlock, string> = {
  'may-not-file': t('maintenance.maintenance.filingBlock.mayNotFile'),
  'not-waiting': t('maintenance.maintenance.filingBlock.notWaiting'),
  'search-asked': t('maintenance.maintenance.filingBlock.searchAsked'),
  'no-station': NEEDS_STATION,
  'slots-full': t('maintenance.maintenance.filingBlock.slotsFull'),
};

export const filingBlockOf = (detail: PatternDetail): string | null =>
  detail.filingBlock === null || detail.filingBlock === 'search-refused'
    ? null
    : FILING_BLOCKS[detail.filingBlock];

const CHANGE_BLOCKS = {
  dismiss: t('maintenance.maintenance.changeBlock.mayNotDismiss'),
  unlink: t('maintenance.maintenance.changeBlock.mayNotUnlink'),
  retract: t('maintenance.maintenance.changeBlock.mayNotRetract'),
} as const;

// Why this person may not change a pattern or a correction, or null when they may. A server from before this does not say; it answers the request.
export const changeBlockOf = (
  { mayChange }: { readonly mayChange?: boolean },
  change: keyof typeof CHANGE_BLOCKS,
): string | null => (mayChange === false ? CHANGE_BLOCKS[change] : null);

export const filingOffered = (detail: PatternDetail): boolean =>
  detail.filingBlock !== 'search-refused';

export const PATTERNS_NOTE = t('maintenance.maintenance.patternsNote');

export const PATTERN_HEADINGS: readonly NestedHeading[] = [
  {
    label: t('maintenance.maintenance.heading.pattern'),
    indent: 'edge',
    size: 'minmax(16rem,3fr)',
  },
  {
    label: t('maintenance.maintenance.heading.seen'),
    size: 'minmax(10rem,max-content)',
  },
  {
    label: t('maintenance.maintenance.heading.foundBy'),
    size: 'minmax(9rem,max-content)',
  },
  {
    label: t('maintenance.maintenance.heading.cause'),
    size: 'minmax(9rem,max-content)',
  },
  {
    label: t('maintenance.maintenance.heading.state'),
    size: 'minmax(12rem,1fr)',
  },
];

export const unpricedOf = (spend: GroupingSpend): string | undefined =>
  spend.unpriced === 0
    ? undefined
    : t('maintenance.maintenance.sessionsWithoutPrice', {
        count: spend.unpriced,
      });

export const GROUPING_SPEND_TILES = [
  { label: t('maintenance.maintenance.spentThisMonth'), detail: true },
  { label: t('maintenance.maintenance.monthlyCap'), detail: true },
] as const;

export const listedPatterns = (line: LineMaintenance): readonly Pattern[] =>
  line.patterns.filter((each) => each.state !== 'watching' || filesNow(each));

export const addressedOf = (pattern: Pattern): AddressedCorrections | null =>
  pattern.source === 'corrections' ? pattern.addressed : null;

export type FixProofTone = FixProofResponseDto['conclusion'];

export type FixProofView = {
  readonly key: string;
  readonly tone: FixProofTone;
  readonly pullRequest: string;
  readonly title: string;
  readonly summary: string;
};

const PROOF_TONE_WORDS: Record<FixProofTone, string> = {
  success: t('maintenance.maintenance.proof.success'),
  failure: t('maintenance.maintenance.proof.failure'),
  neutral: t('maintenance.maintenance.proof.neutral'),
};

export const fixProofToneOf = (tone: FixProofTone): string =>
  PROOF_TONE_WORDS[tone];

const pullRequestNumberOf = (url: string): string => {
  const found = /\/pull\/(\d+)/.exec(url);

  return found ? `#${found[1]}` : url;
};

// Spotlight's verdict on the head of each open pull request of the fix, as GitHub shows it in the check "Spotlight: fix removes the cause".
export const fixProofsOf = (pattern: Pattern): readonly FixProofView[] =>
  pattern.fixProofs.map((each) => ({
    key: each.pullRequest,
    tone: each.conclusion,
    pullRequest: pullRequestNumberOf(each.pullRequest),
    title: each.title,
    summary: each.summary,
  }));

export type PatternRow = {
  pattern: Pattern;
  // Why it is filed with the pattern above it, when it is linked under one shown here.
  linked: string | null;
};

// The patterns in their order, each linked one right under the pattern it is filed with.
export const patternRowsOf = (
  patterns: readonly Pattern[],
): readonly PatternRow[] => {
  const shown = new Set(patterns.map((each) => each.id));
  const under = (pattern: Pattern): string | null =>
    pattern.link !== null && shown.has(pattern.link.patternId)
      ? pattern.link.patternId
      : null;

  return patterns
    .filter((each) => under(each) === null)
    .flatMap((lead) => [
      { pattern: lead, linked: null },
      ...patterns
        .filter((each) => under(each) === lead.id)
        .map((each) => ({ pattern: each, linked: each.link?.reason ?? null })),
    ]);
};

export const linkedLineOf = (reason: string): string =>
  t('maintenance.maintenance.linkedReason', { reason });

const REFUSED_PREFIXES = [
  'The pattern cannot be filed: ',
  'The station search cannot start: ',
];

// A sentence ends at a stop followed by a space or the end, so amounts such as 20.49 stay whole.
const SENTENCE_END = /[.!?](?=\s|$)/;

// Why Spotlight refused to file the pattern or start its search, in its first sentence.
export const refusalOf = (message: string): string => {
  const prefix = REFUSED_PREFIXES.find((each) => message.startsWith(each));
  const reason = prefix === undefined ? message : message.slice(prefix.length);
  const end = SENTENCE_END.exec(reason);

  return end ? reason.slice(0, end.index + 1) : reason;
};

export type TaskCorrection = TaskCorrectionResponseDto;

// What a retracted correction says, in place of counting against the agent.
export const RETRACTED = t('maintenance.maintenance.retracted');

export const RETRACT = t('maintenance.maintenance.retract');

// What a correction says when GitHub never told whether its base moved under the run.
export const CAUSE_UNKNOWN = t('maintenance.maintenance.causeUnknown');
