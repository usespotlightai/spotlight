import type {
  CheckCorrectionDto,
  CorrectionDto,
  LinkedPatternDto,
  PatternChangeVerdictDto,
  PatternDetailDto,
  PatternDto,
  PatternFixLandedAgainDto,
  PatternFromCorrectionsDto,
  PatternFromUsageDto,
  PatternRouteDto,
  RateChangeDto,
  FindingProseDto,
  ProsePartDto,
  UsageFindingDto,
  PatternOutsideChangeDto,
  PatternVerdictWaitDto,
  UsageSettlingDto,
} from '@maintenance/application/dto/maintenance.dto';
import type { CorrectionsWithoutRunPort } from '@maintenance/application/ports/corrections-without-run.port';
import type {
  LinesPort,
  MaintainedLine,
} from '@maintenance/application/ports/lines.port';
import type { RunCountsPort } from '@maintenance/application/ports/run-counts.port';
import type {
  StationIcon,
  StationIconsPort,
} from '@maintenance/application/ports/station-icons.port';
import type { UsageMemoriesPort } from '@maintenance/application/ports/usage-memories.port';
import type { WorkPort } from '@maintenance/application/ports/work.port';
import {
  addressedOf,
  addressedOfEach,
} from '@maintenance/application/services/addressed-patterns';
import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import {
  type CorrectionEvidence,
  type Pattern,
  type PatternCanaryVerdict,
  type PatternFixRevert,
  READY_AT,
  RESOLVED_AFTER_MS,
  type UsageEvidence,
} from '@maintenance/domain/aggregates/pattern.aggregate';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import type { AddressedCorrections } from '@maintenance/domain/services/addressed-corrections';
import {
  changeOutcomeOf,
  type Recurrences,
  untakenWords,
} from '@maintenance/domain/services/config-change-verdict';
import { correctionRatesOf } from '@maintenance/domain/services/correction-rate';
import { filingBlockOf } from '@maintenance/domain/services/filing-block';
import { takesMaintenanceTasks } from '@maintenance/domain/services/filing-station';
import { fixLandedAgainOf } from '@maintenance/domain/services/fix-landed-again';
import {
  conclusionOf,
  fixProofReport,
} from '@maintenance/domain/services/fix-proof';
import { memoryChangePullRequest } from '@maintenance/domain/services/memory-change-pull-request';
import {
  filingKindOf,
  leadOf,
  linkGroupOf,
  linkRouteOf,
} from '@maintenance/domain/services/pattern-links';
import {
  type LineRouting,
  waitingReasonOf,
} from '@maintenance/domain/services/pattern-waiting-reason';
import { counted } from '@maintenance/domain/services/usage-detectors/finding-text';
import type {
  FindingProse,
  ProsePart,
} from '@maintenance/domain/value-objects/finding-prose';
import {
  DAY_MS,
  everyRunCountsAt,
  settlesAt,
  USAGE_DETECTOR_RULES,
  type UsageSettleWindow,
} from '@maintenance/domain/value-objects/usage-detector';
import type { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { CHANGE_VERDICT_DAYS } from '@shared-kernel/domain/change-verdict-window';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

const iso = (at: Date | null): string | null => at?.toISOString() ?? null;

// An apply that undid a config change names no revert, so the link is the change it undid.
const revertLinkOf = (
  revert: PatternFixRevert,
): { pullRequest: string; number: number | null } => {
  const link = revert.by ?? revert.fix;

  if (!link) {
    throw new InconsistentStateError(
      'pattern',
      'names neither the revert nor the fix',
    );
  }

  return { pullRequest: link.value, number: link.number };
};

interface ProseLookup {
  readonly icons: ReadonlyMap<string, StationIcon>;
  readonly titles: ReadonlyMap<string, string>;
}

const prosePartOf = (part: ProsePart, lookup: ProseLookup): ProsePartDto =>
  part.kind === 'station'
    ? {
        kind: 'station',
        text: part.name,
        icon: lookup.icons.get(part.stationId.value) ?? null,
      }
    : { kind: part.kind, text: part.text };

const proseOf = (
  prose: FindingProse,
  lookup: ProseLookup,
): FindingProseDto => ({
  headline: prose.headline,
  paragraphs: prose.paragraphs.map((each) =>
    each.map((part) => prosePartOf(part, lookup)),
  ),
  share: prose.share && { ...prose.share },
  proposal:
    prose.proposal && prose.proposal.map((part) => prosePartOf(part, lookup)),
  examplesLead: prose.examplesLead,
});

const findingOf = (
  finding: UsageFinding,
  lookup: ProseLookup,
): UsageFindingDto => ({
  proposal: finding.proposal,
  prose: finding.prose && proseOf(finding.prose, lookup),
  facts: finding.shownFacts.map((each) => ({ ...each })),
  examples: finding.examples.map((each) => ({
    runId: each.runId.value,
    taskTitle: lookup.titles.get(each.taskId.value) ?? null,
    beganAt: each.beganAt.toISOString(),
    note: each.note,
    output: each.output,
    failedTests: [...(each.failedTests ?? [])],
  })),
});

const settlingOf = (
  pattern: Pattern,
  evidence: UsageEvidence,
): UsageSettlingDto | null => {
  const { settling } = evidence;
  const since = pattern.fixingSince;

  if (!settling || !since) {
    return null;
  }

  const window: UsageSettleWindow =
    USAGE_DETECTOR_RULES[evidence.detector].settle;

  if (window.kind === 'review') {
    throw new InconsistentStateError(
      'pattern',
      'counts runs settling while it settles by a review',
    );
  }

  if (window.kind === 'time') {
    if (settling.tasks === null) {
      throw new InconsistentStateError(
        'pattern',
        'settles over a time window without counting its tasks',
      );
    }

    return {
      window: 'time',
      runs: settling.runs,
      tasks: settling.tasks,
      settlesAt: settlesAt(window, since).toISOString(),
    };
  }

  const { waitingFor } = settling;

  if (waitingFor === 'window-end') {
    throw new InconsistentStateError(
      'pattern',
      'waits for a time window to end while it settles on runs',
    );
  }

  return {
    window: 'runs',
    runs: settling.runs,
    needs: window.runs,
    waitingFor,
    everyRunCountsAt: everyRunCountsAt(window, since).toISOString(),
  };
};

const vouchedBeforeMerge: Readonly<
  Record<PatternCanaryVerdict['from'], string>
> = {
  canary: '; its canary already tried it on live tasks before the merge',
  'unused-removal': '',
};

// While nothing after the merge counts yet, or never will; null once the runs since the take do.
const takeWaitOf = (pattern: Pattern): string | null => {
  if (pattern.awaitsTake) {
    return `The change merged, but Spotlight has not seen the station take it yet. It reaches the runs only when a person applies the Terraform of the line. Spotlight judges it on runs after that, up to ${CHANGE_VERDICT_DAYS} days after the merge.`;
  }

  return pattern.takeUnknown && !pattern.watchesStationHarm
    ? 'Spotlight cannot tell when the station takes this change, so it will not judge whether it helped.'
    : null;
};

// Without a canary, Spotlight cannot tell here whether a gate or a person passed the change.
const verdictWaitOf = (pattern: Pattern): PatternVerdictWaitDto | null => {
  const due = pattern.verdictDue;

  if (!due) {
    return null;
  }

  const vouched = due.vouchedBy ? vouchedBeforeMerge[due.vouchedBy] : '';
  const watched = pattern.watchesStationHarm
    ? `Spotlight cannot count this pattern on each run, so it waits up to ${CHANGE_VERDICT_DAYS} days for Insights to measure the station's runs after the change, to catch harm${vouched}.`
    : `Watching live runs to confirm the fix. Narrow patterns can take up to ${CHANGE_VERDICT_DAYS} days, because the check counts every run at the station${vouched}.`;

  return {
    pullRequest: due.fix.pullRequest.value,
    mergedAt: due.fix.mergedAt.toISOString(),
    verdictBy: due.by.toISOString(),
    says: takeWaitOf(pattern) ?? watched,
  };
};

// While its search waits on an outside change, or once that resolved it: credits the search or pull request that made the change when known, else a config change.
const outsideChangeViewOf = (
  pattern: Pattern,
): PatternOutsideChangeDto | null => {
  const change = pattern.outsideFix;

  if (!change) {
    return null;
  }

  const { pullRequest } = change;
  const number = pullRequest?.number ?? null;
  const named = number === null ? 'its pull request' : `#${number}`;
  const credit =
    pullRequest === null
      ? 'a config change'
      : change.searchId === null
        ? `the change in ${named}`
        : `search ${change.searchId.slice(0, 8)}’s change in ${named}`;

  return {
    pullRequest: pullRequest?.value ?? null,
    number,
    searchId: change.searchId,
    liveSince: change.liveSince.toISOString(),
    says:
      pattern.state === 'resolved'
        ? `Fixed by ${credit}.`
        : `Watching runs since ${credit}.`,
  };
};

const seenOver = ({ count, runs }: Recurrences): string =>
  `${counted(count, 'time', 'times')} over ${counted(runs, 'run', 'runs')}`;

// An ended verdict stays on the view, so that a watch that saw no run reads as not exercised rather than vanishing.
const changeVerdictViewOf = (
  pattern: Pattern,
): PatternChangeVerdictDto | null => {
  const fix = pattern.searchFix;
  const verdict = fix?.verdict;

  if (!fix || !verdict) {
    return null;
  }

  const { before, after } = verdict;
  const outcome = changeOutcomeOf(verdict);
  const afterDays = verdict.afterDays ?? CHANGE_VERDICT_DAYS;
  const afterWindow = verdict.sinceTake
    ? 'since the station took the change'
    : `in the ${counted(afterDays, 'day', 'days')} after the change`;
  const beforeWindow = `in the ${CHANGE_VERDICT_DAYS} days before`;
  const against = verdict.sinceTake
    ? `${beforeWindow} the merge`
    : beforeWindow;
  const compared =
    before && after
      ? `the pattern was seen ${seenOver(after)} ${afterWindow}, against ${seenOver(before)} ${against}`
      : '';
  const corrected =
    before && after
      ? `${after.count} of ${counted(after.runs, 'run', 'runs')} corrected ${afterWindow}, against ${before.count} of ${counted(before.runs, 'run', 'runs')} ${against}`
      : '';

  const { measured } = verdict;
  const measuredRuns = measured
    ? `Insights measured the station's ${counted(measured.runsAfter, 'run', 'runs')} after the change against ${counted(measured.runsBefore, 'run', 'runs')} before`
    : '';
  const station = verdict.counts === 'station-outcome';
  const says: Record<typeof outcome, string> = {
    helped: `Helped: ${compared}.`,
    worse: `Worse: ${compared}. Spotlight suggested reverting it.`,
    'no-effect': `No effect: ${compared}.`,
    inconclusive: station
      ? 'Inconclusive: Insights could not compare the station’s runs before and after the change, so the harm watch ended without a verdict.'
      : before?.runs === 0
        ? `Inconclusive: no run at the station ${beforeWindow} the change to compare with.`
        : `Inconclusive: too few recurrences to tell; ${compared}.`,
    'not-exercised':
      verdict.counts !== undefined
        ? `Not exercised: no run at the station ${afterWindow}, so the harm watch checked nothing.`
        : `Not exercised: no run at the station ${afterWindow}, so Spotlight could not tell whether it helped.`,
    unmeasured:
      'Unmeasured: Spotlight cannot count this pattern on each run, so it could not compare before and after the change.',
    harm: measured
      ? `Harm found: ${measuredRuns}, worse on ${measured.worseOn.join(', ')}. Spotlight suggested reverting it.`
      : `Harm found: ${corrected}. Spotlight suggested reverting it.`,
    'no-harm': measured
      ? `No harm found: ${measuredRuns}, and none was worse.`
      : `No harm found: ${corrected}.`,
  };

  return {
    pullRequest: fix.pullRequest.value,
    mergedAt: fix.mergedAt.toISOString(),
    endedAt: verdict.at.toISOString(),
    outcome,
    confidence: verdict.confidence,
    counts: verdict.counts ?? 'pattern',
    before,
    after,
    afterDays,
    says: untakenWords(verdict) ?? says[outcome],
  };
};

// The other patterns of its line filed with it: its lead and the lead's other followers, or its own followers.
const linkedOf = (
  pattern: Pattern,
  onLine: readonly Pattern[],
): LinkedPatternDto[] => {
  const lead = leadOf(pattern, onLine);
  const group = linkGroupOf(pattern, onLine);

  return group.length < 2
    ? []
    : group
        .filter((each) => !each.id.equals(pattern.id))
        .map((each) => ({
          id: each.id.value,
          summary: each.summary,
          state: each.state,
          reason: each === lead ? null : (each.link?.reason ?? null),
          lead: each === lead,
        }));
};

// A line Spotlight no longer knows routes nothing by itself.
const NO_ROUTING: LineRouting = {
  files: false,
  searches: false,
  takesTasks: false,
};

const routingOf = (line: MaintainedLine | null): LineRouting =>
  line
    ? {
        files: line.files,
        searches: line.searches,
        takesTasks: takesMaintenanceTasks(line.station),
      }
    : NO_ROUTING;

const sum = (values: readonly number[]): number =>
  values.reduce((total, each) => total + each, 0);

export class PatternViews {
  constructor(
    private readonly corrections: CorrectionRepository,
    private readonly withoutRun: CorrectionsWithoutRunPort,
    private readonly patterns: PatternRepository,
    private readonly lines: LinesPort,
    private readonly runs: RunCountsPort,
    private readonly work: WorkPort,
    private readonly memories: UsageMemoriesPort,
    private readonly icons: StationIconsPort,
    private readonly clock: ClockPort,
  ) {}

  async summaries(patterns: readonly Pattern[]): Promise<PatternDto[]> {
    const now = this.clock.now();
    const addressed = await addressedOfEach(this.work, patterns);
    const onLines = await this.onLinesOf(patterns);
    const routings = await this.routingsOf(patterns);
    const lookup = await this.lookupOf(patterns);
    const viewed = await Promise.all(
      patterns.map((each) =>
        this.summaryOf(
          each,
          now,
          addressed.get(each.id.value) ?? null,
          onLines.get(each.lineId.value) ?? patterns,
          routings.get(each.lineId.value) ?? NO_ROUTING,
          lookup,
        ),
      ),
    );

    return viewed.sort(
      (a, b) => b.rank - a.rank || b.lastSeenAt.localeCompare(a.lastSeenAt),
    );
  }

  async detail(pattern: Pattern, mayAct: boolean): Promise<PatternDetailDto> {
    const now = this.clock.now();
    const { evidence } = pattern;
    const onLine = await this.patterns.ofLine(pattern.lineId, 'skip');
    const route = await this.routeOf(pattern);
    const line = await this.lines.line(pattern.lineId);
    const routing = routingOf(line);
    const filingBlock = filingBlockOf(
      pattern,
      {
        hasStation: (line?.station ?? null) !== null,
        maxOpen: line?.maxOpen ?? 0,
      },
      onLine,
      now,
      mayAct,
    );

    const fixLandedAgain = await this.fixLandedAgainOf(pattern);

    if (evidence.source === 'usage') {
      return {
        source: 'usage',
        pattern: this.fromUsageOf(
          pattern,
          evidence,
          now,
          onLine,
          route,
          routing,
          await this.lookupOf([pattern]),
        ),
        filingBlock,
        mayChange: mayAct,
        fixLandedAgain,
      };
    }

    const corrections = await this.corrections.find(
      evidence.members.map((each) => each.correctionId),
    );
    const checked = new Map(
      (evidence.historyCheck?.results ?? []).map(
        (each) => [each.correctionId.value, each.outcome] as const,
      ),
    );

    return {
      source: 'corrections',
      pattern: await this.fromCorrectionsOf(
        pattern,
        evidence,
        now,
        await addressedOf(this.work, pattern),
        onLine,
        route,
        routing,
      ),
      filingBlock,
      mayChange: mayAct,
      fixLandedAgain,
      corrections: corrections.map((each): CorrectionDto => ({
        id: each.id.value,
        taskId: each.taskId.value,
        source: each.source,
        text: each.text,
        repository:
          each.place?.repository.value ?? each.pair?.repository.value ?? null,
        path: each.place?.path ?? null,
        lineStart: each.place?.lines?.start ?? null,
        lineEnd: each.place?.lines?.end ?? null,
        before: each.pair?.before ?? null,
        after: each.pair?.after ?? null,
        at: each.at.toISOString(),
        checked: checked.get(each.id.value) ?? null,
      })),
    };
  }

  private async fixLandedAgainOf(
    pattern: Pattern,
  ): Promise<PatternFixLandedAgainDto | null> {
    const taskId = pattern.fixingSince && pattern.fixedIn;
    const corrections = taskId ? await this.corrections.ofTask(taskId) : [];

    if (!taskId || !corrections.some((each) => each.revert !== null)) {
      return null;
    }

    const merges = await this.work.mergedPullRequests([taskId]);
    const landed = fixLandedAgainOf(
      pattern,
      corrections,
      merges.map((each) => ({
        url: PullRequestUrl.of(each.url),
        mergedAt: each.mergedAt,
        merged: true,
        closed: true,
      })),
    );

    return (
      landed && {
        pullRequest: landed.pullRequest.value,
        number: landed.pullRequest.number,
        revertedBy: landed.revert.by.value,
        reason: landed.revert.reason,
        reverted: landed.revert.fix?.value ?? null,
      }
    );
  }

  // The corrections on the line in the last 30 days that no run could take.
  async lineWithoutRun(lineId: LineId): Promise<number> {
    const now = this.clock.now();

    return this.withoutRun.countOnLine(
      lineId,
      new Date(now.getTime() - RESOLVED_AFTER_MS),
      now,
    );
  }

  async lineRate(stations: readonly StationId[]): Promise<RateChangeDto> {
    const now = this.clock.now();
    const mid = new Date(now.getTime() - RESOLVED_AFTER_MS);
    const start = new Date(mid.getTime() - RESOLVED_AFTER_MS);
    const windows = [
      { from: start, to: mid },
      { from: mid, to: now },
    ];
    const counted = await Promise.all(
      stations.map(async (station) => ({
        runs: await this.runs.atStation(station, windows),
        corrections: await Promise.all(
          windows.map((window) =>
            this.corrections.countAtStation(
              station.value,
              window.from,
              window.to,
            ),
          ),
        ),
      })),
    );

    return correctionRatesOf(
      {
        corrections: sum(counted.map((each) => each.corrections[0])),
        runs: sum(counted.map((each) => each.runs[0])),
      },
      {
        corrections: sum(counted.map((each) => each.corrections[1])),
        runs: sum(counted.map((each) => each.runs[1])),
      },
    );
  }

  private async onLinesOf(
    patterns: readonly Pattern[],
  ): Promise<ReadonlyMap<string, readonly Pattern[]>> {
    const lines = [
      ...new Map(
        patterns.map((each) => [each.lineId.value, each.lineId]),
      ).values(),
    ];

    return new Map(
      await Promise.all(
        lines.map(
          async (lineId) =>
            [lineId.value, await this.patterns.ofLine(lineId, 'skip')] as const,
        ),
      ),
    );
  }

  private async lookupOf(patterns: readonly Pattern[]): Promise<ProseLookup> {
    const findings = patterns.flatMap((each) =>
      each.evidence.source === 'usage' ? [each] : [],
    );

    if (findings.length === 0) {
      return { icons: new Map(), titles: new Map() };
    }

    const lineIds = [
      ...new Map(
        findings.map((each) => [each.lineId.value, each.lineId]),
      ).values(),
    ];
    const taskIds = [
      ...new Map(
        findings.flatMap((each) =>
          each.evidence.source === 'usage'
            ? each.evidence.finding.examples.map(
                (example) => [example.taskId.value, example.taskId] as const,
              )
            : [],
        ),
      ).values(),
    ];

    const [icons, titles] = await Promise.all([
      this.icons.ofLines(lineIds),
      taskIds.length === 0
        ? new Map<string, string>()
        : this.work.taskNames(taskIds),
    ]);

    return { icons, titles };
  }

  private async routingsOf(
    patterns: readonly Pattern[],
  ): Promise<ReadonlyMap<string, LineRouting>> {
    const lineIds = [
      ...new Map(
        patterns.map((each) => [each.lineId.value, each.lineId]),
      ).values(),
    ];

    return new Map(
      await Promise.all(
        lineIds.map(
          async (lineId) =>
            [lineId.value, routingOf(await this.lines.line(lineId))] as const,
        ),
      ),
    );
  }

  private async fixOf(
    pattern: Pattern,
    now: Date,
  ): Promise<RateChangeDto | null> {
    const since = pattern.fixingSince;

    if (!since) {
      return null;
    }

    const windows = [
      { from: new Date(since.getTime() - RESOLVED_AFTER_MS), to: since },
      { from: since, to: now },
    ];
    const stations = [
      ...new Set(pattern.members.map((each) => each.stationId.value)),
    ].map((each) => StationId.of(each));
    const runs = await Promise.all(
      stations.map((station) => this.runs.atStation(station, windows)),
    );
    const inWindow = (from: Date, to: Date) =>
      pattern.members.filter(
        (each) =>
          each.at.getTime() >= from.getTime() &&
          each.at.getTime() < to.getTime(),
      ).length;

    return correctionRatesOf(
      {
        corrections: inWindow(windows[0].from, windows[0].to),
        runs: sum(runs.map((each) => each[0])),
      },
      {
        corrections: inWindow(windows[1].from, windows[1].to),
        runs: sum(runs.map((each) => each[1])),
      },
    );
  }

  private async summaryOf(
    pattern: Pattern,
    now: Date,
    addressed: AddressedCorrections | null,
    onLine: readonly Pattern[],
    routing: LineRouting,
    lookup: ProseLookup,
  ): Promise<PatternDto> {
    const { evidence } = pattern;
    const route = await this.routeOf(pattern);

    return evidence.source === 'usage'
      ? this.fromUsageOf(pattern, evidence, now, onLine, route, routing, lookup)
      : this.fromCorrectionsOf(
          pattern,
          evidence,
          now,
          addressed,
          onLine,
          route,
          routing,
        );
  }

  private async routeOf(pattern: Pattern): Promise<PatternRouteDto | null> {
    const { route } = pattern;

    if (!route) {
      return null;
    }

    return {
      kind: route.kind,
      taskId: route.kind === 'task' ? route.taskId.value : null,
      proposalId: route.kind === 'memory' ? route.proposalId : null,
      revisionId: route.kind === 'memory-change' ? route.revisionId : null,
      retirementId: route.kind === 'memory-change' ? route.retirementId : null,
      pullRequest:
        route.kind === 'memory-change'
          ? memoryChangePullRequest(
              await this.memories.reviewIn(
                { workspaceId: pattern.workspaceId, teamId: pattern.teamId },
                {
                  revisionId: route.revisionId,
                  retirementId: route.retirementId,
                },
              ),
            )
          : null,
    };
  }

  private baseOf(
    pattern: Pattern,
    now: Date,
    onLine: readonly Pattern[],
    route: PatternRouteDto | null,
    routing: LineRouting,
  ) {
    const filesTo = filingKindOf(pattern, onLine);

    const tally = pattern.tally;
    const recent = pattern.recentTally(now);

    return {
      id: pattern.id.value,
      lineId: pattern.lineId.value,
      key: pattern.key,
      summary: pattern.summary,
      type: pattern.type,
      state: pattern.state,
      rank: pattern.rank(now),
      seen: tally.seen,
      tasks: tally.tasks,
      recentSeen: recent.seen,
      recentTasks: recent.tasks,
      lastSeenAt: pattern.lastSeenAt.toISOString(),
      surfacedAt: iso(pattern.surfacedAt),
      fixingSince: iso(pattern.fixingSince),
      searchEnd: pattern.searchEnd
        ? {
            at: pattern.searchEnd.at.toISOString(),
            reason: pattern.searchEnd.reason,
            waitsFor: pattern.searchEnd.waitsFor,
            handOver: pattern.searchEnd.handOver && {
              ...pattern.searchEnd.handOver,
              changes: pattern.searchEnd.handOver.changes.map((each) => ({
                ...each,
              })),
            },
          }
        : null,
      searchRefusal: pattern.searchRefusal
        ? {
            at: pattern.searchRefusal.at.toISOString(),
            reason: pattern.searchRefusal.reason,
          }
        : null,
      searchBlock: pattern.searchBlock
        ? {
            at: pattern.searchBlock.since.toISOString(),
            reason: pattern.searchBlock.reason,
          }
        : null,
      searchPullRequest: pattern.searchPullRequest
        ? {
            pullRequest: pattern.searchPullRequest.value,
            number: pattern.searchPullRequest.number,
          }
        : null,
      configFix: pattern.configFix
        ? {
            mergedAt: pattern.configFix.mergedAt.toISOString(),
            files: pattern.configFix.files,
            unappliedAt: iso(pattern.configFix.unappliedAt),
            unappliedParts:
              pattern.configFix.unappliedParts?.map((each) => ({
                kind: each.kind,
                key: each.kind === 'skill' ? each.key : null,
              })) ?? null,
          }
        : null,
      fixRevert: pattern.fixRevert
        ? {
            at: pattern.fixRevert.at.toISOString(),
            ...revertLinkOf(pattern.fixRevert),
            reason: pattern.fixRevert.reason,
            fix: pattern.fixRevert.fix?.value ?? null,
            fixNumber: pattern.fixRevert.fix?.number ?? null,
          }
        : null,
      handBack: pattern.handBack
        ? {
            at: pattern.handBack.at.toISOString(),
            taskId: pattern.handBack.taskId.value,
            reason: pattern.handBack.reason,
          }
        : null,
      fixProofs: pattern.fixProofs.map((each) => ({
        pullRequest: each.pullRequest,
        head: each.head,
        kind: each.proof.kind,
        conclusion: conclusionOf(each.proof.kind),
        ...fixProofReport(each.proof, each.head),
        at: each.at.toISOString(),
      })),
      dismissedUntil: iso(pattern.dismissal?.until ?? null),
      dismissedReason: pattern.dismissal?.reason ?? null,
      verdictWait: verdictWaitOf(pattern),
      changeVerdict: changeVerdictViewOf(pattern),
      outsideChange: outsideChangeViewOf(pattern),
      route,
      filesTo,
      waitingReason: waitingReasonOf(pattern, filesTo, routing, now),
      stationIds: pattern.stations.map((each) => each.value),
      link: pattern.link
        ? {
            patternId: pattern.link.to.value,
            reason: pattern.link.reason,
            at: pattern.link.at.toISOString(),
          }
        : null,
      linked: linkedOf(pattern, onLine),
      linkRoute: linkRouteOf(pattern, onLine),
      merges: pattern.merges.map((each) => ({
        summary: each.summary,
        reason: each.reason,
        at: each.at.toISOString(),
      })),
    };
  }

  private fromUsageOf(
    pattern: Pattern,
    evidence: UsageEvidence,
    now: Date,
    onLine: readonly Pattern[],
    route: PatternRouteDto | null,
    routing: LineRouting,
    lookup: ProseLookup,
  ): PatternFromUsageDto {
    return {
      ...this.baseOf(pattern, now, onLine, route, routing),
      source: 'usage',
      detector: evidence.detector,
      stationId: evidence.stationId.value,
      finding: findingOf(evidence.finding, lookup),
      settling: settlingOf(pattern, evidence),
    };
  }

  private async fromCorrectionsOf(
    pattern: Pattern,
    evidence: CorrectionEvidence,
    now: Date,
    addressed: AddressedCorrections | null,
    onLine: readonly Pattern[],
    route: PatternRouteDto | null,
    routing: LineRouting,
  ): Promise<PatternFromCorrectionsDto> {
    const check = evidence.historyCheck;

    return {
      ...this.baseOf(pattern, now, onLine, route, routing),
      source: 'corrections',
      threshold: {
        seen: READY_AT.seen,
        tasks: READY_AT.tasks,
        withinDays: Math.round(READY_AT.withinMs / DAY_MS),
      },
      historyCheck: check
        ? { command: check.command, at: check.at.toISOString(), ...check.tally }
        : null,
      fix: await this.fixOf(pattern, now),
      addressed,
    };
  }
}

export const checkCorrectionOf = (each: Correction): CheckCorrectionDto => ({
  id: each.id.value,
  source: each.source,
  text: each.text,
  repository:
    each.place?.repository.value ?? each.pair?.repository.value ?? null,
  path: each.place?.path ?? null,
  lines: each.place?.lines ?? null,
  before: each.pair?.before ?? null,
  after: each.pair?.after ?? null,
  uncheckable: each.uncheckable,
});
