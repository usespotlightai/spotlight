import type {
  CanarySettings,
  CanaryStationsPort,
} from '@replays/application/ports/canary-stations.port';
import type { JudgesPort } from '@replays/application/ports/judges.port';
import type { LinesPort } from '@replays/application/ports/lines.port';
import type { CanaryBaselines } from '@replays/application/services/canary-baselines.service';
import type {
  SearchMonth,
  SearchMonths,
} from '@replays/application/services/search-months.service';
import type { StationConfigs } from '@replays/application/services/station-configs.service';
import {
  Canary,
  type CanaryApproval,
} from '@replays/domain/aggregates/canary.aggregate';
import type { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import { CanaryRunningError } from '@replays/domain/exceptions/canary-running.error';
import type { CanaryRepository } from '@replays/domain/repositories/canary.repository';
import type { CandidateRepository } from '@replays/domain/repositories/candidate.repository';
import type { ConfigPullRequestRepository } from '@replays/domain/repositories/config-pull-request.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import {
  type CanaryHorizon,
  canaryHorizonOf,
  type HorizonTerms,
  canaryWindowOf,
  type StationBaseline,
} from '@replays/domain/services/canary-horizon';
import type { CanaryOutlook } from '@replays/domain/services/canary-route';
import { fitsMonth } from '@replays/domain/services/search-month';
import { CanaryId } from '@replays/domain/value-objects/canary-id.vo';
import type { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import type { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { heldBecause } from '@replays/domain/value-objects/team-judge.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { firstOf } from '@shared-kernel/domain/item-at';

// The canary is judged at this error rate across all its guards.
const CANARY_ALPHA = 0.05;

const DAY_MS = 24 * 60 * 60_000;

const CANARY_REFUSALS = [
  'pull-request-not-open',
  'judging-held',
  'canary-off',
  'live-changed',
  'station-has-canary',
  'candidate-gone',
  'no-ceiling',
  'canary-month-spent',
  'undecidable',
  'longer-than-window',
  'variant-refused',
  'judge-claims',
] as const;

type CanaryRefusal = (typeof CANARY_REFUSALS)[number];

export type CanaryStart =
  | { readonly outcome: 'started'; readonly canary: Canary }
  | {
      readonly outcome: 'refused';
      readonly reason: CanaryRefusal;
      readonly detail: string | null;
    };

const refused = (
  reason: CanaryRefusal,
  detail: string | null = null,
): CanaryStart => ({ outcome: 'refused', reason, detail });

const undecidableBecause = (
  baseline: StationBaseline,
  horizon: Extract<CanaryHorizon, { decidable: false }>,
  windowDays: number,
): string => {
  const volume = `at about ${Math.round(baseline.runsPerDay)} runs a day`;
  const showing =
    horizon.aim === 'pattern'
      ? 'show the pattern gone and bound harm'
      : 'show the config no worse than live';

  return horizon.days === null
    ? `${volume}, a canary at this station could not ${showing} within a year`
    : `${volume}, a canary at this station needs about ${horizon.days} days to ${showing}, over its ${windowDays}-day window`;
};

const termsOf = (
  settings: CanarySettings,
  atLeastDays: number | null = null,
): HorizonTerms => ({
  share: settings.share,
  margin: settings.margin,
  harmMargin: settings.harmMargin,
  alpha: CANARY_ALPHA,
  windowDays: Math.floor(settings.windowMilliseconds / DAY_MS),
  atLeastDays: atLeastDays ?? undefined,
});

// Runs an approved config pull request's config on a share of its station's live tasks, before it merges.
export class StartCanary {
  constructor(
    private readonly canaries: CanaryRepository,
    private readonly pullRequests: ConfigPullRequestRepository,
    private readonly candidates: CandidateRepository,
    private readonly searches: Pick<SearchRepository, 'find'>,
    private readonly configs: StationConfigs,
    private readonly lines: LinesPort,
    private readonly stations: CanaryStationsPort,
    private readonly baselines: CanaryBaselines,
    private readonly months: SearchMonths,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
    private readonly judges: JudgesPort,
    private readonly transaction: TransactionPort,
  ) {}

  // Whether a canary of the pull request could run and decide in the line's window, asked before it opens.
  async outlook(pullRequest: ConfigPullRequest): Promise<CanaryOutlook> {
    const { lineId, stationId } = pullRequest.station;
    const settings = await this.stations.settingsOf(lineId);
    const ceiling =
      (await this.lines.stationSettings(lineId, stationId))?.search?.ceiling ??
      null;

    const { searchId } = pullRequest;

    if (!settings?.enabled || !ceiling || !searchId) {
      return { kind: 'off' };
    }

    const horizon = canaryHorizonOf(
      await this.baselines.of(pullRequest.station, searchId),
      termsOf(settings),
    );

    return horizon.decidable
      ? { kind: 'decidable', days: horizon.days, onPass: settings.onPass }
      : { kind: 'undecidable', days: horizon.days, onPass: settings.onPass };
  }

  // A person may ask for a longer canary than the station's volume needs, up to the line's window: after one that ended before a partial fix could show.
  async start(
    pullRequestId: ConfigPullRequestId,
    approval: CanaryApproval,
    days: number | null = null,
  ): Promise<CanaryStart> {
    const pullRequest = await this.pullRequests.find(pullRequestId);
    const { basedOn, proposing } = pullRequest ?? {};

    if (pullRequest?.current !== 'opened' || !basedOn || !proposing) {
      return refused('pull-request-not-open');
    }

    // A canary's runs are judged, so none starts while judging is held: nothing is spent that cannot be judged.
    const held = heldBecause(await this.judges.of(pullRequest.teamId));

    if (held !== null) {
      return refused('judging-held', held);
    }

    const { searchId, candidateId } = pullRequest;

    if (!searchId || !candidateId) {
      return refused('judge-claims');
    }

    const { lineId, stationId } = pullRequest.station;
    const running = await this.canaries.runningAt(stationId);

    if (running) {
      return running.pullRequestId.equals(pullRequestId)
        ? { outcome: 'started', canary: running }
        : refused('station-has-canary');
    }

    const settings = await this.stations.settingsOf(lineId);

    if (!settings?.enabled) {
      return refused('canary-off');
    }

    const live = await this.configs.live(lineId, stationId);

    if (!live?.fingerprint.equals(basedOn)) {
      return refused('live-changed');
    }

    const candidate = await this.candidates.find(candidateId);

    if (!candidate?.fingerprint.equals(proposing)) {
      return refused('candidate-gone');
    }

    const now = this.clock.now();
    const policy =
      (await this.lines.stationSettings(lineId, stationId))?.search ?? null;
    const ceiling =
      policy?.canaryCeiling(
        policy.ceilingSized
          ? ((await this.searches.find(searchId))?.budget.ceiling ?? null)
          : null,
      ) ?? null;

    if (!ceiling) {
      return refused('no-ceiling');
    }

    // Asked before the station's variant opens, and again as the canary is saved.
    const month = live.search
      ? await this.months.of(lineId, live.search, now)
      : null;
    const spent = month && this.monthSpent(month, ceiling);

    if (spent !== null) {
      return (
        (await this.startedMeanwhile(pullRequestId)) ??
        refused('canary-month-spent', spent)
      );
    }

    const baseline = await this.baselines.of(pullRequest.station, searchId);
    const windowDays = Math.floor(settings.windowMilliseconds / DAY_MS);

    if (days !== null && days > windowDays) {
      return refused(
        'longer-than-window',
        `${days} days asked, the line's canary window is ${windowDays} days`,
      );
    }

    // Another canary after one that ended before the pattern clearly went down runs the whole window unless a person asked for less.
    const atLeastDays =
      days ??
      ((await this.endedPatternUnclear(pullRequestId)) ? windowDays : null);
    const horizon = canaryHorizonOf(baseline, termsOf(settings, atLeastDays));

    if (!horizon.decidable) {
      return refused(
        'undecidable',
        undecidableBecause(baseline, horizon, windowDays),
      );
    }

    const { decidableBy, endsAt } = canaryWindowOf(
      horizon,
      now,
      settings.windowMilliseconds,
    );
    const canary = Canary.start({
      id: CanaryId.of(this.ids.generate()),
      station: pullRequest.station,
      pullRequestId,
      searchId,
      candidateId,
      basedOn,
      proposing,
      commit: pullRequest.lastCommit,
      plan: {
        aim: horizon.aim,
        share: settings.share,
        margin: settings.margin,
        harmMargin: horizon.harmMargin,
        alpha: CANARY_ALPHA,
        decidableBy,
        endsAt,
        onPass: settings.onPass,
        ceiling: ceiling.amount,
        currency: ceiling.currency,
      },
      approval,
      at: now,
    });
    const kept = await this.keptWithVariant(canary, candidate.block, month);

    return kept.outcome === 'refused'
      ? ((await this.startedMeanwhile(pullRequestId)) ?? kept)
      : kept;
  }

  // The station's variant and the canary are saved together or not at all: a variant without its canary would take tasks that nothing reads, and hold the station until its window ends. The month is locked after the variant opened, so that the lock is not held while the config is compiled; nothing else that holds a month's lock opens or closes a variant.
  private async keptWithVariant(
    canary: Canary,
    block: StationBlock,
    month: SearchMonth | null,
  ): Promise<CanaryStart> {
    const { station, plan } = canary;

    try {
      return await this.transaction.inTransaction(async () => {
        const opened = await this.stations.open({
          canaryId: canary.id,
          workspaceId: station.workspaceId,
          lineId: station.lineId,
          stationId: station.stationId,
          block: block.value,
          share: plan.share,
          endsAt: plan.endsAt,
        });

        if (opened.outcome !== 'opened') {
          this.logger.info(
            { stationId: station.stationId.value, opened },
            'A station refused the variant of a canary',
          );

          // Another canary's that started meanwhile, one's that ended a moment ago, or one that an old crash left behind.
          return opened.outcome === 'taken'
            ? refused('station-has-canary')
            : refused('variant-refused', opened.reason);
        }

        const spentMeanwhile =
          month &&
          this.monthSpent(
            await this.months.locked(station, month.ceilings, canary.startedAt),
            { amount: plan.ceiling, currency: plan.currency },
          );

        if (spentMeanwhile !== null) {
          await this.stations.close(station.stationId, canary.id);

          return refused('canary-month-spent', spentMeanwhile);
        }

        await this.canaries.add(canary);

        return { outcome: 'started', canary };
      });
    } catch (error) {
      // Nobody may call start inside another transaction: this one would join it, and the error caught here would leave it aborted.
      if (error instanceof CanaryRunningError) {
        return refused('station-has-canary');
      }
      throw error;
    }
  }

  private async endedPatternUnclear(
    pullRequestId: ConfigPullRequestId,
  ): Promise<boolean> {
    const newest = firstOf(
      (await this.canaries.ofPullRequest(pullRequestId))
        .flatMap((each) => (each.end ? [each.end] : []))
        .sort((one, other) => other.at.getTime() - one.at.getTime()),
    );

    return newest?.because === 'pattern-unclear';
  }

  // A canary starts when its ceiling fits what is left of the line's canary month, as a search must fit its own.
  private monthSpent(
    { ceilings, tally }: SearchMonth,
    ceiling: { readonly amount: number; readonly currency: string },
  ): string | null {
    const amount = (of: Money) => `${of.amount.toFixed(2)} ${of.currency}`;

    return fitsMonth(
      ceilings,
      tally,
      'canary',
      Money.of(ceiling.amount, ceiling.currency),
    )
      ? null
      : `the line's canary proposals and canaries committed ${amount(tally.canary)} of this month's canary ceiling, ${amount(ceilings.canary)}, and a canary holds up to ${ceiling.amount.toFixed(2)} ${ceiling.currency}. To allow it, ${ceilings.canaryMonth === 'sized' ? `${ceilings.sizedFrom ? 'set' : 'raise'} monthly_ceiling, which caps the canary month Spotlight sizes,` : 'raise canary_monthly_ceiling'} in the search block of the line in Terraform${tally.canary.currency === ceiling.currency ? ` to at least ${amount(tally.canary.plus(Money.of(ceiling.amount, ceiling.currency)))}` : ''}`;
  }

  // A person and a review approving the same pull request at once start one canary.
  private async startedMeanwhile(
    pullRequestId: ConfigPullRequestId,
  ): Promise<CanaryStart | null> {
    const running = (await this.canaries.ofPullRequest(pullRequestId)).find(
      (each) => each.isRunning,
    );

    return running ? { outcome: 'started', canary: running } : null;
  }
}
