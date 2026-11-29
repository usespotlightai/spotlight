import type {
  LinesPort,
  MaintainedLine,
} from '@maintenance/application/ports/lines.port';
import type {
  UsageRunsPlace,
  UsageRunsPort,
} from '@maintenance/application/ports/usage-runs.port';
import {
  Pattern,
  type UsageSettling,
} from '@maintenance/domain/aggregates/pattern.aggregate';
import { PatternVersionConflictError } from '@maintenance/domain/exceptions/pattern-version-conflict.error';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import {
  COST_OUTLIER_SETTLE_READ,
  costOutlierFinding,
  costOutlierRunsToRead,
  costOutlierSettleScope,
  costOutlierSettling,
  type SettleScope,
} from '@maintenance/domain/services/usage-detectors/cost-outlier';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import {
  type UsageFinding,
  usageKeyOf,
} from '@maintenance/domain/value-objects/usage-finding.vo';
import type { UsageStation } from '@maintenance/domain/value-objects/usage-run';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { ErrorReportsPort } from '@shared-kernel/application/ports/error-reports.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';

const SWEEP_EVERY_MS = 6 * 60 * 60 * 1000;

export class DetectUsagePatterns implements PendingJobsPort {
  readonly name = 'Usage pattern detection';

  #sweptAt: Date | null = null;

  constructor(
    private readonly patterns: PatternRepository,
    private readonly runs: UsageRunsPort,
    private readonly lines: LinesPort,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly reports: ErrorReportsPort,
  ) {}

  async processDue(): Promise<void> {
    const now = this.clock.now();

    if (
      this.#sweptAt &&
      now.getTime() - this.#sweptAt.getTime() < SWEEP_EVERY_MS
    ) {
      return;
    }

    this.#sweptAt = now;
    await this.sweep();
  }

  async sweep(): Promise<void> {
    for (const line of await this.lines.all()) {
      await this.reported(() => this.sweptLine(line));
    }
  }

  private async reported(work: () => Promise<void>): Promise<void> {
    await work().catch((error: unknown) => {
      if (!(error instanceof PatternVersionConflictError)) {
        this.reports.report(error, { source: this.name });
      }
    });
  }

  private async sweptLine(line: MaintainedLine): Promise<void> {
    const known = new Map<string, Pattern>();

    for (const pattern of await this.patterns.ofLine(line.id)) {
      const { evidence } = pattern;

      if (evidence.source !== 'usage') {
        continue;
      }

      if (line.stations.some((each) => each.id.equals(evidence.stationId))) {
        known.set(pattern.key, pattern);
      } else {
        await this.reported(() => this.patterns.save(pattern.withdrawn()));
      }
    }

    for (const station of line.stations) {
      await this.reported(() =>
        this.swept(
          line,
          station,
          known.get(usageKeyOf('cost-outlier', station.id)) ?? null,
        ),
      );
    }
  }

  private async swept(
    line: MaintainedLine,
    station: UsageStation,
    known: Pattern | null,
  ): Promise<void> {
    const place = {
      workspaceId: line.workspaceId,
      teamId: line.teamId,
      stationId: station.id,
    };

    if (known?.state === 'fixing') {
      await this.settled(known, station, place);
      return;
    }

    const now = this.clock.now();
    const baselineRuns = this.runs.baselineRuns;
    const finding = costOutlierFinding({
      station,
      runs: await this.runs.latest(place, costOutlierRunsToRead(baselineRuns)),
      baselineRuns,
      now,
    });

    if (known) {
      await this.savedWhenChanged(
        known,
        known.measured(finding, now, line.enabled),
      );
      return;
    }

    if (finding) {
      await this.patterns.add(
        Pattern.ofFinding({
          ...this.placeOf(line),
          finding,
          now,
          surfaces: line.enabled,
        }),
      );
    }
  }

  private async settled(
    pattern: Pattern,
    station: UsageStation,
    place: UsageRunsPlace,
  ): Promise<void> {
    const { evidence, fixingSince } = pattern;

    if (evidence.source !== 'usage' || !fixingSince) {
      return;
    }

    const now = this.clock.now();
    const scope = costOutlierSettleScope({
      finding: evidence.finding,
      fixingSince,
      now,
    });
    const settling = scope
      ? await this.settlingAfter({
          place,
          station,
          finding: evidence.finding,
          fixingSince,
          scope,
        })
      : costOutlierSettling({
          station,
          afterFix: [],
          finding: evidence.finding,
          scope,
        });

    await this.savedWhenChanged(pattern, pattern.settledBy(settling, now));
  }

  private async settlingAfter(input: {
    place: UsageRunsPlace;
    station: UsageStation;
    finding: UsageFinding;
    fixingSince: Date;
    scope: SettleScope;
  }): Promise<UsageSettling> {
    let count = COST_OUTLIER_SETTLE_READ.runs;

    for (;;) {
      const afterFix = await this.runs.firstAfter(input.place, {
        count,
        after: input.fixingSince,
        otherThan: input.scope.otherThan,
      });
      const settling = costOutlierSettling({
        station: input.station,
        afterFix,
        finding: input.finding,
        scope: input.scope,
      });

      if (
        count >= COST_OUTLIER_SETTLE_READ.cap ||
        afterFix.length < count ||
        settling.kind !== 'waiting' ||
        settling.progress.waitingFor !== 'another-task'
      ) {
        return settling;
      }

      count = COST_OUTLIER_SETTLE_READ.cap;
    }
  }

  private placeOf(line: MaintainedLine) {
    return {
      id: PatternId.of(this.ids.generate()),
      workspaceId: line.workspaceId,
      teamId: line.teamId,
      lineId: line.id,
    };
  }

  private async savedWhenChanged(
    pattern: Pattern,
    next: Pattern,
  ): Promise<void> {
    if (next !== pattern) {
      await this.patterns.save(next);
    }
  }
}
