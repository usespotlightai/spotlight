import type { HashPort } from '@replays/application/ports/hash.port';
import type {
  ControlShortfall,
  LiveRunsAwaited,
  MonthRoom,
  SplitTasks,
} from '@replays/application/rendering/station-change-refusals';
import type { ReplayCalibrations } from '@replays/application/services/replay-calibrations.service';
import type { SearchMonths } from '@replays/application/services/search-months.service';
import type { SearchRunDispatching } from '@replays/application/services/search-run-dispatch.service';
import type {
  LiveStandard,
  SetHealths,
} from '@replays/application/services/set-healths.service';
import type { ReplaySet } from '@replays/domain/aggregates/replay-set.aggregate';
import type { StationSearchSchedule } from '@replays/domain/aggregates/station-search-schedule.aggregate';
import type { ReplaySetRepository } from '@replays/domain/repositories/replay-set.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import {
  type CalibrationGate,
  type CalibrationStatus,
  measuredAaOf,
  seedCalibrates,
} from '@replays/domain/services/calibration-status';
import type { ClaimFlips } from '@replays/domain/services/claim-flips';
import {
  type ConfigPrice,
  judgedSearchBudget,
  liveRunsAwaitedOf,
  type SearchShortfall,
  seedPricesCalibration,
  searchShortfall,
} from '@replays/domain/services/comparable-sample';
import {
  classingTasksOf,
  gatedTasksOf,
  spentGateTasksOf,
} from '@replays/domain/services/pattern-gate';
import { poolOf } from '@replays/domain/services/search-month';
import { objectiveFor } from '@replays/domain/services/search-objective';
import {
  controlDrawOf,
  controlTasksOf,
} from '@replays/domain/services/search-proofs';
import {
  type HealthRefusal,
  healthRefusalsOf,
  type MonthRefusal,
  monthRecheckAfter,
  refusedRecheckAfter,
  type SetSkipReason,
  setVerdict,
} from '@replays/domain/services/search-schedule';
import {
  type SearchWarning,
  searchWarningsOf,
} from '@replays/domain/services/search-warnings';
import type { SetHealth } from '@replays/domain/services/set-health';
import {
  type SearchMonthLeft,
  searchBudgetOf,
  type SizedSearch,
} from '@replays/domain/services/sized-ceilings';
import type { ControlSizing } from '@replays/domain/value-objects/candidate-proof';
import {
  type ControlDraw,
  HeldOutSplit,
  type SplitRefusal,
  splitTasksIn,
} from '@replays/domain/value-objects/held-out-split.vo';
import type { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import type { SearchAgent } from '@replays/domain/value-objects/search-agent.vo';
import { SearchBudget } from '@replays/domain/value-objects/search-budget.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { SearchObjective } from '@replays/domain/value-objects/search-objective';
import type { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

type SplitReading = SplitRefusal | HeldOutSplit;

export type SearchReadiness =
  | {
      readonly kind: 'skip';
      readonly reason: SetSkipReason | 'monthly-ceiling';
      readonly checkAfter: Date;
      readonly warning: SearchWarning | null;
      readonly claimFlips: readonly ClaimFlips[];
      readonly shortfall: SearchShortfall | null;
      readonly setTasks: SplitTasks | null;
      readonly liveRuns: LiveRunsAwaited | null;
      readonly control: ControlShortfall | null;
      // What the month has left against the smallest search here, when it has too little.
      readonly month: MonthRoom | null;
    }
  | {
      readonly kind: 'go';
      readonly calibrationWarning: SearchWarning | null;
      readonly id: SearchId;
      readonly set: ReplaySet;
      readonly agent: SearchAgent | null;
      readonly budget: SearchBudget;
      readonly calibrates: boolean;
      readonly objective: SearchObjective;
      readonly split: HeldOutSplit;
      // The held-out control tasks the start draws the split with.
      readonly control: ControlDraw;
    };

// The gates a search of the station meets before anything about the search itself: the set's health and the live config's calibration.
export interface SearchGates {
  readonly health: SetHealth;
  readonly calibration: CalibrationStatus | null;
  readonly gate: CalibrationGate | null;
  readonly objective: SearchObjective;
  readonly warnings: readonly SearchWarning[];
  // What those gates refuse a search for, first what the schedule skips for.
  readonly refusals: readonly HealthRefusal[];
  // The least stable claims, when the judge disagrees with itself.
  readonly claimFlips: readonly ClaimFlips[];
}

// The search the month holds now, or why it holds none: only second judgings keep out one that fits once their verdicts are in.
const sizedIn = (
  month: {
    readonly left: SearchMonthLeft;
    readonly leftOnceJudged: SearchMonthLeft;
  },
  sizing: (left: SearchMonthLeft) => SizedSearch,
): { readonly sized: SizedSearch; readonly refused: MonthRefusal | null } => {
  const sized = sizing(month.left);

  if (sized.kind === 'fits') {
    return { sized, refused: null };
  }

  return {
    sized,
    refused:
      sizing(month.leftOnceJudged).kind === 'fits'
        ? 'awaiting-verdicts'
        : sized.kind,
  };
};

export interface ReadinessInput {
  readonly set: ReplaySet;
  readonly schedule: StationSearchSchedule;
  readonly policy: SearchPolicy;
  readonly stationAgent: SearchAgent | null;
  readonly iterations: number | null;
  // The candidates each iteration proposes, when not the default: a cost ladder's rungs.
  readonly perIteration?: number | null;
  readonly agentless: boolean;
  readonly aim?: PatternAim | null;
  // The set as it will be once the search starts, while another one still holds it; without it, the set as it is stored.
  readonly refreshed?: ReplaySet | null;
}

export class CheckSearchReadiness {
  constructor(
    private readonly sets: ReplaySetRepository,
    private readonly searches: SearchRepository,
    private readonly healths: SetHealths,
    private readonly searchRuns: SearchRunDispatching,
    private readonly calibrations: ReplayCalibrations,
    private readonly months: SearchMonths,
    private readonly hash: HashPort,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
  ) {}

  // What a run of the live config costs, from runs of that config only, and a session of its judge.
  async livePriceOf(
    set: ReplaySet,
    currency: string,
  ): Promise<ConfigPrice | null> {
    return this.calibrations.priceOf(set, currency);
  }

  async check(input: ReadinessInput): Promise<SearchReadiness> {
    const { policy } = input;
    const set =
      input.refreshed ?? (await this.sets.find(input.set.id)) ?? input.set;
    const standard = await this.healths.standardAt(set.station);
    const aim = input.aim ?? null;
    const gates = await this.gatesOf(set, standard, policy.objective, aim);
    const { calibration, gate, objective } = gates;
    const asked = input.agentless
      ? SearchBudget.agentless({
          ceiling: policy.ceiling,
          repeats: policy.repeats,
        })
      : SearchBudget.automatic({
          ceiling: policy.ceiling,
          iterations: input.iterations,
          repeats: policy.repeats,
          perIteration: input.perIteration ?? null,
        });
    const id = SearchId.of(this.ids.generate());
    const sized = this.calibrations.controlSizingOf(
      calibration,
      policy.catastropheMargin,
      { candidate: asked.repeats, seed: asked.seedRepeats },
    );
    const control = controlDrawOf(
      aim,
      sized,
      aim ? aim.splitOf(set.entries) : set.entries,
    );
    const split = this.splitOf(
      id,
      set,
      aim,
      input.schedule,
      aim === null
        ? []
        : spentGateTasksOf(
            await this.searches.ofStation(set.station.stationId),
            aim,
          ),
      control,
    );
    const calibrates =
      standard.fingerprint !== null &&
      seedCalibrates(
        await this.healths.calibrationWanted(set, standard.fingerprint),
        calibration,
        set,
      );
    const priced =
      typeof split !== 'string' && standard.fingerprint !== null
        ? await this.calibrations.priceOf(set, asked.ceiling.currency)
        : null;
    const seedPriced = seedPricesCalibration(
      calibrates,
      this.calibrations.standard,
    );
    const calibrationTasks =
      seedPriced && typeof split !== 'string'
        ? await this.calibrations.seedCalibrationTasksOf(set, split, aim)
        : null;
    // Proposing for a canary replays none of the pattern's tasks.
    const patternTasks =
      aim && !aim.provesOnCanary
        ? set.entries.filter((each) => aim.isPatternTask(each.taskId)).length
        : 0;
    // Each run of the search is judged that many more times, marking the pattern's claim (R11-P1-78).
    const claimMarks = aim?.claimMarksPerRun ?? 0;
    const month =
      typeof split === 'string' ? null : await this.monthOf(set, policy, aim);
    const sizedSearch =
      typeof split === 'string' || !month
        ? null
        : {
            room: month.room,
            ...sizedIn(month, (left) =>
              searchBudgetOf(policy, {
                budget: asked,
                split,
                calibrates,
                price: priced,
                calibrationTasks,
                patternTasks,
                claimMarks,
                month: left,
              }),
            ),
          };
    const ceilinged = sizedSearch?.sized.budget ?? asked;
    const overMonth =
      sizedSearch && sizedSearch.sized.kind !== 'fits'
        ? {
            ...sizedSearch.room,
            planned: sizedSearch.sized.least,
            awaitsVerdicts: sizedSearch.refused === 'awaiting-verdicts',
          }
        : null;
    // The ceiling pays for the runs and for judging them (R10-21).
    const budget =
      typeof split === 'string'
        ? ceilinged
        : judgedSearchBudget(ceilinged, split, calibrates, priced, claimMarks);
    const affords =
      typeof split !== 'string' && budget.affords(split, calibrates);
    const price = affords ? priced : null;
    const awaited = liveRunsAwaitedOf(seedPriced, price);
    const shortfall = affords
      ? searchShortfall({
          budget,
          split,
          calibrates,
          price,
          calibrationTasks,
          patternTasks,
          claimMarks,
        })
      : null;
    const recheckAfter = refusedRecheckAfter(
      this.clock.now(),
      policy.periodMilliseconds,
    );
    const verdictInput = {
      now: this.clock.now(),
      periodMs: policy.periodMilliseconds,
      tooSmall: split === 'too-small',
      calibrating: gate?.kind === 'calibrating',
      awaitingLiveRuns: awaited !== null,
      warnings: gates.warnings,
      objective,
      freshHeldOut: split !== 'no-fresh',
      affordable: typeof split === 'string' || (affords && !shortfall),
      agent: input.agentless ? null : this.agentOf(policy, input.stationAgent),
      needsAgent: !input.agentless,
      replaysUntrusted: aim?.replaysUntrusted === true,
    };
    // A borderline reading grows on more of the set's tasks before a search
    // relies on it, and only for a search the month holds; whatever else holds
    // the search back, the month included, is said first.
    const growing =
      gate?.kind === 'calibrating' &&
      calibration?.kind === 'borderline' &&
      !calibration.measuring;
    const unheld = setVerdict({ ...verdictInput, calibrating: false });

    if (growing && !overMonth && unheld.kind === 'go') {
      // The set may be as a refresh would leave it, not saved: the growth takes the same tasks in.
      await this.calibrations.grow(
        set,
        aim && !aim.provesOnCanary ? aim.tasks : [],
      );
    }

    const verdict =
      growing && (unheld.kind === 'skip' || overMonth)
        ? unheld
        : setVerdict(verdictInput);

    if (verdict.kind === 'skip') {
      return {
        ...verdict,
        shortfall: verdict.reason === 'ceiling-too-low' ? shortfall : null,
        liveRuns: verdict.reason === 'awaiting-live-runs' ? awaited : null,
        control: null,
        month: overMonth,
        setTasks:
          verdict.reason === 'set-too-small'
            ? this.splitTasksOf(set, aim)
            : null,
        claimFlips:
          verdict.warning?.kind === 'judge-unstable' ? gates.claimFlips : [],
      };
    }
    if (typeof split === 'string') {
      return {
        kind: 'skip',
        reason: split === 'too-small' ? 'set-too-small' : 'no-fresh-held-out',
        checkAfter: recheckAfter,
        warning: null,
        claimFlips: [],
        shortfall: null,
        setTasks: split === 'too-small' ? this.splitTasksOf(set, aim) : null,
        liveRuns: null,
        control: null,
        month: null,
      };
    }

    const underpowered = this.underpowered(set, aim, sized);

    if (underpowered) {
      return {
        kind: 'skip',
        reason: 'control-underpowered',
        checkAfter: recheckAfter,
        warning: null,
        claimFlips: [],
        shortfall: null,
        setTasks: null,
        liveRuns: null,
        control: underpowered,
        month: overMonth,
      };
    }

    if (overMonth) {
      return {
        kind: 'skip',
        reason: 'monthly-ceiling',
        checkAfter: monthRecheckAfter(
          this.clock.now(),
          policy,
          sizedSearch?.refused ?? 'over-month',
        ),
        warning: null,
        claimFlips: [],
        shortfall: null,
        setTasks: null,
        liveRuns: null,
        control: null,
        month: overMonth,
      };
    }

    return {
      kind: 'go',
      calibrationWarning: gate?.kind === 'go' ? gate.warning : null,
      id,
      set,
      agent: verdict.agent,
      budget,
      calibrates,
      objective,
      split,
      control,
    };
  }

  // The month the search draws from, by the pool its aim spends from.
  private async monthOf(
    set: ReplaySet,
    policy: SearchPolicy,
    aim: PatternAim | null,
  ): Promise<{
    readonly room: Omit<MonthRoom, 'planned'>;
    readonly left: SearchMonthLeft;
    readonly leftOnceJudged: SearchMonthLeft;
  }> {
    const pool = poolOf(aim);
    const now = this.clock.now();
    const { lineId } = set.station;
    const { ceilings, tally, onceJudged } = await this.months.of(
      lineId,
      policy,
      now,
    );

    return {
      room: {
        pool,
        committed: tally[pool],
        ceiling: ceilings[pool],
        sizedFrom: ceilings.sizedFrom,
        canaryMonth: ceilings.canaryMonth,
      },
      left: {
        ceiling: ceilings[pool],
        left: tally[pool].leftUnder(ceilings[pool]),
      },
      leftOnceJudged: {
        ceiling: ceilings[pool],
        left: onceJudged[pool].leftUnder(ceilings[pool]),
      },
    };
  }

  // The live runs a new live config still needs before a search with no pattern's aim, as the schedule starts, can price the calibration its seed starts with.
  async liveRunsAwaitedAt(
    set: ReplaySet,
    currency: string,
  ): Promise<LiveRunsAwaited | null> {
    const { fingerprint } = await this.healths.standardAt(set.station);
    const seedPriced =
      fingerprint !== null &&
      seedPricesCalibration(
        seedCalibrates(
          await this.healths.calibrationWanted(set, fingerprint),
          await this.calibrations.statusOf(set),
          set,
        ),
        this.calibrations.standard,
      );

    return seedPriced
      ? liveRunsAwaitedOf(
          seedPriced,
          await this.calibrations.priceOf(set, currency),
        )
      : null;
  }

  // The same gates the schedule meets, for a station looked at outside a search.
  async gatesAt(
    set: ReplaySet,
    objective: SearchObjective | null,
  ): Promise<SearchGates> {
    return this.gatesOf(
      set,
      await this.healths.standardAt(set.station),
      objective,
      null,
    );
  }

  private async gatesOf(
    set: ReplaySet,
    standard: LiveStandard,
    requested: SearchObjective | null,
    aim: PatternAim | null,
  ): Promise<SearchGates> {
    const health = await this.healths.ofSet(set, standard);
    const calibration = await this.calibrations.statusOf(set);
    const gate = calibration
      ? await this.calibrations.gateOf(set, calibration, aim)
      : null;
    const objective = objectiveFor(requested, health, aim !== null);
    const warnings = [
      ...searchWarningsOf(
        health,
        this.calibrations.standard,
        measuredAaOf(calibration, this.calibrations.standard),
      ),
      ...(gate?.kind === 'refused' ? [gate.warning] : []),
    ];
    const refusals = healthRefusalsOf(warnings, objective);

    return {
      health,
      calibration,
      gate,
      objective,
      warnings,
      refusals,
      claimFlips:
        refusals.some((each) => each.reason === 'judge-unstable') &&
        health.judge &&
        !health.judge.earlierConfig
          ? await this.healths.claimFlipsIn(health.judge.replayId)
          : [],
    };
  }

  private splitTasksOf(set: ReplaySet, aim: PatternAim | null): SplitTasks {
    return {
      tasks: splitTasksIn(aim ? aim.splitOf(set.entries) : set.entries),
      outsidePattern: aim?.provesOnCanary === true,
    };
  }

  private splitOf(
    id: SearchId,
    set: ReplaySet,
    aim: PatternAim | null,
    schedule: StationSearchSchedule,
    spent: readonly TaskId[],
    control: ControlDraw,
  ): SplitReading {
    return HeldOutSplit.tryDraw({
      searchId: id,
      entries: aim ? aim.splitOf(set.entries) : set.entries,
      hash: (text) => this.hash.sha256(text),
      excluding: [...gatedTasksOf(aim, set.entries), ...spent],
      keptIfRoom: classingTasksOf(aim, set.entries),
      searchedBefore: schedule.searchedTasks,
      control,
    });
  }

  // Gate (b) needs enough control tasks, outside the pattern's unless it is on nearly every task, to bound a loss at the line's margin; strict calibration refuses a set without them.
  private underpowered(
    set: ReplaySet,
    aim: PatternAim | null,
    sizing: ControlSizing,
  ): ControlShortfall | null {
    // Proposing for a canary, a bound it cannot power is only noted: the canary is the proof.
    if (aim?.provesOnCanary) {
      return null;
    }

    const isControl = controlTasksOf(aim, set.entries);
    const control = new Set(
      set.entries
        .filter((each) => isControl(each.taskId))
        .map((each) => each.taskId.value),
    ).size;

    return this.calibrations.standard.refuses &&
      !sizing.assumed &&
      control < sizing.needed
      ? {
          tasks: control,
          outsidePattern: set.entries.some((each) => !isControl(each.taskId)),
          needed: sizing.needed,
          discordance: sizing.discordance,
          margin: sizing.margin,
        }
      : null;
  }

  private agentOf(
    policy: SearchPolicy,
    stationAgent: SearchAgent | null,
  ): SearchAgent | null {
    const agent = policy.agent ?? stationAgent;

    return agent && !this.searchRuns.agentProblem(agent) ? agent : null;
  }
}
