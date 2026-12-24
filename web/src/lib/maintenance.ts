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
import {
  DEFAULT_PERIOD,
  insightsPath,
  patternOf,
  viewOf,
} from '@/lib/insights';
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

const counted = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`;

const SEEN: Record<Pattern['source'], [string, string]> = {
  corrections: ['correction', 'corrections'],
  usage: ['run', 'runs'],
};

export const seenOf = (pattern: Pattern): string =>
  `${counted(pattern.seen, ...SEEN[pattern.source])} on ${counted(pattern.tasks, 'task', 'tasks')}`;

const DETECTORS: Record<UsageDetector, string> = {
  'cost-outlier': 'Cost outlier',
  'unused-skill': 'Unused skill or tool',
  'context-pressure': 'Context pressure',
  'hand-off-bounce': 'Hand-off bounce',
  'checks-after-hand-over': 'Checks fail after hand-over',
  'needless-ask': 'Needless ask',
  'failing-tool-call': 'Failing tool call',
  'ineffective-memory': 'Memory with no effect',
  'retry-loop': 'Retry loop',
  'slow-setup': 'Slow setup',
  rediscovery: 'Rediscovery',
  'wasted-order': 'Wasted order',
};

export const foundByOf = (pattern: Pattern): string =>
  pattern.source === 'usage'
    ? `${DETECTORS[pattern.detector]} in the runs`
    : 'Corrections';

const STATES: Record<Pattern['state'], string> = {
  watching: 'Watching',
  surfaced: 'Waiting for the team',
  filed: 'Filed',
  fixing: 'Fixed, watching for new corrections',
  resolved: 'Resolved',
  dismissed: 'Dismissed',
};

const dayOf = (at: string): string =>
  formatDate(new Date(at), { month: 'short', day: 'numeric' });

const fixedOf = (pattern: Pattern): string =>
  pattern.route?.kind === 'team' ? 'Shown to the team' : 'Fixed';

const settlingOf = (pattern: Pattern, settling: UsageSettling): string => {
  const fixed = fixedOf(pattern);

  if (settling.window === 'time') {
    const settles = `${fixed}, settles on ${dayOf(settling.settlesAt)}`;

    return settling.runs === 0
      ? settles
      : `${settles}, seen again in ${counted(settling.runs, 'run', 'runs')} on ${counted(settling.tasks, 'task', 'tasks')} since`;
  }

  const runs = `${settling.runs} of ${settling.needs}`;

  if (
    pattern.route?.kind === 'team' &&
    (settling.waitingFor === 'runs' ||
      settling.waitingFor === 'runs-on-new-config')
  ) {
    return settling.runs === 0
      ? `${fixed}, waiting for runs`
      : `${fixed}, ${runs} runs since then`;
  }

  switch (settling.waitingFor) {
    case 'runs-on-new-config':
      return settling.runs === 0
        ? `${fixed}, waiting for runs on a new config`
        : `${fixed}, ${runs} runs on the new config`;
    case 'runs':
      return `${fixed}, ${runs} runs since the fix`;
    case 'another-task':
      return `${fixed}, waiting for runs on another task`;
    case 'time':
      return `${fixed}, counting runs from ${dayOf(settling.everyRunCountsAt)}`;
  }
};

const IN_MEMORY_REVIEW =
  'Filed, waiting for the team to merge the memory pull request';

const IN_STATION_SEARCH = 'Sent to a station search';

// A station search has it and has changed no config yet: nothing is fixed, so only then has a fixing pattern no date of its fix.
export const isSearched = (pattern: Pattern): boolean =>
  pattern.state === 'fixing' && pattern.fixingSince === null;

// The config pull request its station search opened, with the words around its link: the server sends it only while the team has not merged it.
export const searchProposalOf = (
  pattern: Pattern,
): {
  lead: string;
  pullRequest: string;
  number: string;
  tail: string;
} | null => {
  const opened = pattern.searchPullRequest;

  return opened !== null
    ? {
        lead: 'Config change proposed in',
        pullRequest: opened.pullRequest,
        number:
          opened.number === null ? 'its pull request' : `#${opened.number}`,
        tail: ', waiting for the team to merge it',
      }
    : null;
};

// The fix changed the station config: until the runs take the new config, the pattern is not fixed.
const CHECKING_CONFIG_FIX =
  'Fix merged into the station config, waiting for runs on the new config';

export const filesNow = (pattern: Pattern): boolean =>
  pattern.source === 'corrections' && pattern.state === 'watching';

const watchedOf = (pattern: PatternFromCorrectionsResponseDto): string => {
  const { threshold } = pattern;

  return `Watching: ${pattern.recentSeen} of ${counted(threshold.seen, 'correction', 'corrections')}, ${pattern.recentTasks} of ${counted(threshold.tasks, 'task', 'tasks')} in ${threshold.withinDays} days`;
};

export const stateOf = (pattern: Pattern): string => {
  const proposal = searchProposalOf(pattern);

  if (proposal !== null) {
    return `${proposal.lead} ${proposal.number}${proposal.tail}`;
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
    ? `Fixes a usage pattern: ${seenOf(pattern)}`
    : `Fixes a mistake people corrected: ${seenOf(pattern)}`;

const CAUSES: Record<Pattern['type'], string> = {
  codebase: 'In the code',
  station: 'In the station config',
  process: 'In how the run worked',
  memory: 'In what the team remembers',
};

// A fix that changed the station config shows where the cause was, whatever type the pattern was found as.
export const causeOf = (pattern: Pattern): string =>
  pattern.configFix === null ? CAUSES[pattern.type] : CAUSES.station;

type FiledTo = Exclude<Pattern['filesTo'], 'team'>;

const FILE_LABELS: Record<FiledTo, string> = {
  task: 'File a task',
  search: 'Search the station',
  memory: 'Propose a memory',
  'memory-change': 'Propose forgetting the memory',
};

// Null for a pattern about how the team works, which is never filed.
export const fileLabelOf = (pattern: Pattern): string | null => {
  const { filesTo } = pattern;

  if (filesTo === 'team') {
    return null;
  }

  if (searchEndedOf(pattern) !== null) {
    return 'Search the station again';
  }

  return fixRevertedOf(pattern) === null
    ? FILE_LABELS[filesTo]
    : 'File a new task';
};

// Why a pattern about a station's config goes to a station search and not to a maintenance task, while it waits for the team to send it there.
const SEARCH_ROUTE =
  'The cause is in the station config, so a station search fixes it, not a task.';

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
    return `${end.reason} Apply the Terraform of the line and dismiss the pattern, or search the station again.`;
  }

  if (end.waitsFor === 'applied') {
    return `${end.reason} The station has taken it since. Dismiss the pattern if that fixed it, or search the station again.`;
  }

  const said = `The last search of the station ended without a config change: ${end.reason}`;

  return end.waitsFor === 'team'
    ? `${said} Change the station config by hand if it needs a fix, then dismiss the pattern.`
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
      return `the ${part.key ?? 'changed'} skill`;
    case 'prompt':
      return 'the station’s prompt';
    case 'settings':
      return 'the station’s settings in the Terraform';
  }
};

const listOf = (items: readonly string[]): string =>
  items.length < 2
    ? items.join('')
    : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;

// What the runs still use from before the fix: the parts of the config it changed, or, for a fix merged before Spotlight kept its files, the config as a whole.
const stillUsedOf = (parts: readonly ConfigFixPart[] | null): string =>
  parts !== null && parts.length > 0
    ? `${listOf(parts.map(configFixPartOf))} from before it`
    : 'the config from before it';

// Why a waiting pattern came back after its fix merged: the fix changed the station config files, but the runs of the station did not take the new config. Or null.
export const configFixUnappliedOf = (pattern: Pattern): string | null => {
  const fix = pattern.configFix;

  return pattern.state === 'surfaced' &&
    fix !== null &&
    fix.unappliedAt !== null
    ? `The fix merged on ${dayOf(fix.mergedAt)} and changed the station config files, but the runs of the station still use ${stillUsedOf(fix.unappliedParts)}. The change reaches the runs only when a person applies the Terraform of the line. Apply it and dismiss the pattern, or file the pattern again.`
    : null;
};

export type FixRevert = NonNullable<Pattern['fixRevert']>;

// How a person reverted the merged fix of a waiting pattern's task, or null. The fix failed, so the team decides what to do now.
export const fixRevertedOf = (pattern: Pattern): FixRevert | null =>
  pattern.state === 'surfaced' ? pattern.fixRevert : null;

// The words after the links of a reverted fix ("The fix in #155 was reverted in #162."): why, and what the team can do. A new task must not make the reverted change again.
export const fixRevertTailOf = (revert: FixRevert): string =>
  `${revert.reason === null ? 'The revert does not say why.' : `The reason: ${revert.reason}`} File a new task that removes the cause another way, or dismiss the pattern.`;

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
  message: 'Message',
  'sent-back': 'Sent back',
  held: 'Held as wrong',
  'review-comment': 'Review comment',
  push: 'Push',
  revert: 'Revert',
  'agent-review': 'Agent review',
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
  caught: 'Caught by the new check',
  missed: 'Missed by the new check',
  'too-wide': 'The new check also fails after the fix',
  'not-checkable': 'Not checkable',
};

export const checkOf = (correction: Correction): string | null =>
  correction.checked === null ? null : CHECKS[correction.checked];

export const correctedOn = dayOf;

type CorrectionRateChange = CorrectionRateChangeResponseDto;

const NOTHING_BEFORE = 'No runs before to compare with';

// Only the rates: whether a change made the station better or worse is Insights' verdict.
const comparedWithBefore = ({ before }: CorrectionRateChange): string =>
  before === null ? NOTHING_BEFORE : `${before.toFixed(2)} per run before`;

export const rateChangeOf = (
  change: CorrectionRateChange,
): { value: string; detail: string } => ({
  value: change.after === null ? 'No runs' : change.after.toFixed(2),
  detail: comparedWithBefore(change),
});

export const fixOf = (pattern: Pattern): string | null => {
  if (pattern.source !== 'corrections' || pattern.fix === null) {
    return null;
  }

  const since =
    pattern.fix.after === null
      ? 'No runs yet'
      : `${pattern.fix.after.toFixed(2)} per run`;

  return `${since}. ${comparedWithBefore(pattern.fix)}.`;
};

// The before/after verdict or harm watch on its search's merged change: while due, and what it found once it ended, so that one no run tried does not vanish.
export const changeVerdictOf = (pattern: Pattern): string | null => {
  const ended = pattern.changeVerdict;

  if (ended !== null) {
    return `${ended.says} Ended ${dayOf(ended.endedAt)}.`;
  }

  const wait = pattern.verdictWait;

  return wait === null ? null : `${wait.says} Due by ${dayOf(wait.verdictBy)}.`;
};

export const historyCheckOf = (pattern: Pattern): string | null => {
  if (pattern.source !== 'corrections' || pattern.historyCheck === null) {
    return null;
  }

  const { caught, missed, tooWide, notCheckable } = pattern.historyCheck;

  if (caught + missed + tooWide === 0) {
    const counted =
      notCheckable === 0 ? '' : ` (${notCheckable} not checkable)`;

    return `No correction could be checked${counted}. This does not show that the fix works.`;
  }

  const checked = `${caught} caught, ${missed} missed, ${tooWide} too wide`;

  return notCheckable === 0
    ? checked
    : `${checked}, ${notCheckable} not checkable`;
};

// Corrections no run could take, which the rate leaves out; null when there are none.
export const withoutRunOf = (
  line: Pick<LineMaintenance, 'withoutRun'>,
): string | null =>
  line.withoutRun === 0
    ? null
    : `${line.withoutRun} not linked to a run, so not counted`;

export const closedOf = (line: LineMaintenance): string =>
  `${line.measures.closed} closed without a merge`;

export type GroupingSpend = GroupingSpendResponseDto;

export const spendOf = (spend: GroupingSpend): string =>
  `$${spend.spentUsd.toFixed(2)}`;

export const capOf = (spend: GroupingSpend): string =>
  `$${spend.capUsd.toFixed(2)}`;

export const NO_PATTERNS =
  'No repeated correction and no usage pattern in the runs.';

const NEEDS_STATION = 'Line setting required: maintenance.station';

export const MAINTENANCE_STATION_SETTING = 'Line setting: maintenance.station';

// A refused search is not offered: the pattern's waiting reason says why.
type FilingBlock = Exclude<
  NonNullable<PatternDetail['filingBlock']>,
  'search-refused'
>;

const FILING_BLOCKS: Record<FilingBlock, string> = {
  'not-waiting': 'This pattern no longer waits for the team.',
  'search-asked':
    'A station search is already asked for. Filing opens again if the search does not start.',
  'no-station': NEEDS_STATION,
  'slots-full':
    'Each maintenance slot on this line is taken. Filing opens when a maintenance task finishes.',
};

export const filingBlockOf = (detail: PatternDetail): string | null =>
  detail.filingBlock === null || detail.filingBlock === 'search-refused'
    ? null
    : FILING_BLOCKS[detail.filingBlock];

export const filingOffered = (detail: PatternDetail): boolean =>
  detail.filingBlock !== 'search-refused';

export const PATTERNS_NOTE =
  'Mistakes that people keep correcting, stations whose runs cost far more than their own baseline, skills that no run reads, work that one station keeps sending back to another, and memories whose runs end no better than runs without them. Open a pattern to file a fix or dismiss it. A mistake that people corrected too few times to surface is watched, and you can file it now.';

export const PATTERN_HEADINGS: readonly NestedHeading[] = [
  { label: 'Pattern', indent: 'edge', size: 'minmax(16rem,3fr)' },
  { label: 'Seen', size: 'minmax(10rem,max-content)' },
  { label: 'Found by', size: 'minmax(9rem,max-content)' },
  { label: 'Cause', size: 'minmax(9rem,max-content)' },
  { label: 'State', size: 'minmax(12rem,1fr)' },
];

export const unpricedOf = (spend: GroupingSpend): string | undefined =>
  spend.unpriced === 0
    ? undefined
    : ` ${counted(spend.unpriced, 'session', 'sessions')} had no price in dollars. Spotlight charged a set rate for them.`;

export const GROUPING_SPEND_TILES = [
  { label: 'Spent this month', detail: true },
  { label: 'Monthly cap', detail: true },
] as const;

export const listedPatterns = (line: LineMaintenance): readonly Pattern[] =>
  line.patterns.filter((each) => each.state !== 'watching' || filesNow(each));

export const addressedOf = (pattern: Pattern): AddressedCorrections | null =>
  pattern.source === 'corrections' ? pattern.addressed : null;

// The words around the pull request that possibly fixed a pattern's corrections: "Its correction was fixed on #135. No one has corrected …". They say only what Spotlight saw: no new correction, not that the mistake is gone.
export const addressedWordsOf = (
  addressed: AddressedCorrections,
): { lead: string; tail: string; check: string } => ({
  lead:
    addressed.corrections === 1
      ? 'Its correction was fixed on'
      : `Its ${addressed.corrections} corrections were fixed on`,
  tail: `No one has corrected the same mistake on the ${counted(addressed.tasksSince, 'task', 'tasks')} merged since.`,
  check: 'removed the cause before you file it.',
});

export type FixProofTone = FixProofResponseDto['conclusion'];

export type FixProofView = {
  readonly key: string;
  readonly tone: FixProofTone;
  readonly pullRequest: string;
  readonly title: string;
  readonly summary: string;
};

const PROOF_TONE_WORDS: Record<FixProofTone, string> = {
  success: 'Shown to remove the cause',
  failure: 'Not shown to remove the cause',
  neutral: 'Not shown either way',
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

export const linkedLineOf = (reason: string): string => `Linked: ${reason}`;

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
export const RETRACTED = 'Not counted against the agent.';

export const RETRACT = 'Not the agent’s fault';

// What a correction says when GitHub never told whether its base moved under the run.
export const CAUSE_UNKNOWN = 'GitHub never said whether main moved under it.';
