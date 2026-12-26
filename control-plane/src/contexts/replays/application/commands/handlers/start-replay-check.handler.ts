import type { StartReplayCheckCommand } from '@replays/application/commands/start-replay-check.command';
import type {
  CheckCeilingTooLow,
  NoRunsToReplay,
  ReplayCheckStartedOutcome,
} from '@replays/application/dto/replay-outcomes.dto';
import type { DependencyFactsPort } from '@replays/application/ports/dependency-facts.port';
import type { HashPort } from '@replays/application/ports/hash.port';
import type { JudgesPort } from '@replays/application/ports/judges.port';
import type { StationView } from '@replays/application/ports/lines.port';
import type { PatternAimsPort } from '@replays/application/ports/pattern-aims.port';
import type { PeoplePort } from '@replays/application/ports/people.port';
import type {
  LiveStartingHook,
  PlannedHookReading,
  PlannedHooksPort,
} from '@replays/application/ports/planned-hooks.port';
import { pushNoteOf } from '@replays/application/rendering/push-note.text';
import type { AskedPushes } from '@replays/application/services/asked-pushes.service';
import type {
  CheckEvaluations,
  EvaluatedCheck,
} from '@replays/application/services/check-evaluations.service';
import type { LiveCandidates } from '@replays/application/services/live-candidates.service';
import { patternAimOf } from '@replays/application/services/pattern-aim-of';
import type { RefreshReplaySets } from '@replays/application/services/refresh-replay-sets.service';
import type { ReplayCalibrations } from '@replays/application/services/replay-calibrations.service';
import {
  REPLAY_REVISION_ATTEMPTS,
  REPLAY_REVISION_PAUSE_MS,
} from '@replays/application/services/replay-revisions';
import type { ReplaysAccess } from '@replays/application/services/replays-access.service';
import type { SearchReplaysToReuse } from '@replays/application/services/search-replays-to-reuse.service';
import type { StartCheckReplays } from '@replays/application/services/start-check-replays.service';
import type {
  LiveConfig,
  StationConfigs,
  ValidatedCandidate,
} from '@replays/application/services/station-configs.service';
import type { StopSupersededChecks } from '@replays/application/services/stop-superseded-checks.service';
import { Candidate } from '@replays/domain/aggregates/candidate.aggregate';
import { ReplayCheck } from '@replays/domain/aggregates/replay-check.aggregate';
import type { ReplaySet } from '@replays/domain/aggregates/replay-set.aggregate';
import { ReplayCheckReplacedError } from '@replays/domain/exceptions/replay-check-replaced.error';
import { ReplayCheckUnconfiguredError } from '@replays/domain/exceptions/replay-check-unconfigured.error';
import { UnknownReplaySetError } from '@replays/domain/exceptions/unknown-replay-set.error';
import { UnknownStationError } from '@replays/domain/exceptions/unknown-station.error';
import type { ReplayCheckRepository } from '@replays/domain/repositories/replay-check.repository';
import type { ReplaySetRepository } from '@replays/domain/repositories/replay-set.repository';
import { perRunOf } from '@replays/domain/services/comparable-sample';
import {
  dependenciesChanged,
  hooksToReplay,
} from '@replays/domain/services/dependency-reach';
import {
  type ScoredLive,
  type ScoringField,
  scoredLive,
} from '@replays/domain/services/live-scoring';
import {
  checkReplaysOf,
  checkJudgingOf,
  checkShortfallOf,
} from '@replays/domain/services/replay-check-plan';
import { checkThresholdOf } from '@replays/domain/services/sized-ceilings';
import type { AskedPush } from '@replays/domain/value-objects/asked-push.vo';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CheckedChange } from '@replays/domain/value-objects/checked-change.vo';
import type { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import {
  type Dependency,
  PlannedChanges,
} from '@replays/domain/value-objects/planned-changes.vo';
import { PlannedLine } from '@replays/domain/value-objects/planned-line.vo';
import { PlannedRef } from '@replays/domain/value-objects/planned-ref.vo';
import { ReplayCheckId } from '@replays/domain/value-objects/replay-check-id.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { baselineRepeatsFor } from '@replays/domain/value-objects/replay-repeats';
import type { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import { ReplayedHooks } from '@replays/domain/value-objects/replayed-hooks.vo';
import type { ReusedReplays } from '@replays/domain/value-objects/reused-replays.vo';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { StationHashes } from '@replays/domain/value-objects/station-hashes.vo';
import { StationPath } from '@replays/domain/value-objects/station-path.vo';
import { judgeToStart } from '@replays/domain/value-objects/team-judge.vo';
import {
  forbiddenTo,
  type Invalid,
  type ResourceCreated,
} from '@shared-kernel/application/dto/resource-outcomes.dto';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type {
  IdempotentCreate,
  IdempotentCreatesPort,
} from '@shared-kernel/application/ports/idempotent-creates.port';
import type { IdempotentLookupsPort } from '@shared-kernel/application/ports/idempotent-lookups.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import {
  createIdempotently,
  lookupIdempotentCreate,
} from '@shared-kernel/application/services/create-idempotently';
import { canonicalJson } from '@shared-kernel/domain/canonical-json';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { IdempotencyKey } from '@shared-kernel/domain/value-objects/idempotency-key.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

interface Opened {
  readonly station: StationView;
  readonly address: StationPath;
  readonly live: LiveConfig;
  readonly threshold: ReplayThreshold;
  readonly set: ReplaySet | null;
}

interface Gated extends Opened {
  readonly set: ReplaySet;
}

const withRunsToReplay = (opened: Opened): Gated | NoRunsToReplay => {
  const { set, station } = opened;

  if (set?.hasRunsToReplay) {
    return { ...opened, set };
  }

  return {
    outcome: 'no-runs-to-replay',
    stationKey: station.key,
    set: !set || set.isAtGoneStation ? 'none' : 'empty',
  };
};

const startingHooksAsPlanned = (
  live: readonly LiveStartingHook[],
  planned: ReplayedHooks,
  readings: readonly PlannedHookReading[],
): readonly LiveStartingHook[] => [
  ...live.filter(
    (hook) => !planned.hooks.some((each) => each.key === hook.key),
  ),
  ...planned.hooks.flatMap(({ key, removed }) => {
    const written = readings.find((each) => each.key === key)?.written ?? null;

    return removed || written === null ? [] : [{ key, written }];
  }),
];

interface CheckedHooks {
  readonly hooks: ReplayedHooks;
  readonly readings: readonly PlannedHookReading[];
}

type Validated = Extract<ValidatedCandidate, { ok: true }>;

interface Prepared {
  readonly scored: ScoredLive;
  readonly validated: Validated;
  readonly hooks: ReplayedHooks;
}

interface DependencyChanged {
  readonly outcome: 'dependency-changed';
  readonly changed: readonly Dependency[];
}

type Unprepared =
  | Invalid
  | {
      readonly outcome: 'unchanged';
      readonly scoringPinnedToLive: readonly ScoringField[];
    }
  | DependencyChanged;

// What the key of a request is to start or answer.
interface Asked {
  readonly create: IdempotentCreate;
  // It was answered before, by a check that is no answer any more.
  readonly again: boolean;
}

interface Planned {
  readonly station: unknown;
  readonly line: PlannedLine | null;
  readonly ref: PlannedRef;
  readonly repeats: number;
  readonly changed: PlannedChanges;
}

export class StartReplayCheckHandler implements CommandHandlerPort<
  StartReplayCheckCommand,
  ReplayCheckStartedOutcome
> {
  constructor(
    private readonly access: ReplaysAccess,
    private readonly people: PeoplePort,
    private readonly configs: StationConfigs,
    private readonly snapshots: LiveCandidates,
    private readonly replaying: StartCheckReplays,
    private readonly superseding: StopSupersededChecks,
    private readonly pushes: AskedPushes,
    private readonly evaluations: CheckEvaluations,
    private readonly toReuse: SearchReplaysToReuse,
    private readonly sets: ReplaySetRepository,
    private readonly checks: ReplayCheckRepository,
    private readonly creates: IdempotentCreatesPort,
    private readonly lookups: IdempotentLookupsPort,
    private readonly hash: HashPort,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
    private readonly logger: LoggerPort,
    private readonly dependencies: DependencyFactsPort,
    private readonly plannedHooks: PlannedHooksPort,
    private readonly refreshing: RefreshReplaySets,
    private readonly calibrations: ReplayCalibrations,
    private readonly aims: PatternAimsPort,
    private readonly judges: JudgesPort,
  ) {}

  async execute(
    command: StartReplayCheckCommand,
  ): Promise<ReplayCheckStartedOutcome> {
    try {
      const access = await this.access.forTeam(
        command.teamId,
        command.actor.principal,
      );
      const station = await this.access.keyedStationOn(
        access,
        command.change.lineId,
        command.change.stationKey,
      );

      if (!access.mayPlan) {
        return forbiddenTo('plan');
      }

      // A check's replays are judged, so none starts while judging is held: nothing is spent that cannot be judged.
      judgeToStart(await this.judges.of(TeamId.of(command.teamId)));

      const planned: Planned = {
        station: command.change.station,
        line:
          command.change.line === undefined || command.change.line === null
            ? null
            : PlannedLine.of(command.change.line),
        ref: PlannedRef.of(command.change.reference),
        repeats: command.repeats,
        changed: PlannedChanges.of(command.change.changed),
      };
      const asked: IdempotentCreate = {
        by: command.actor.principal.toString(),
        key: IdempotencyKey.of(command.idempotencyKey),
        request: {
          replayCheck: 'start',
          teamId: command.teamId,
          lineId: command.change.lineId,
          stationKey: command.change.stationKey,
          station: command.change.station,
          line: planned.line?.value ?? null,
          reference: {
            commit: planned.ref.commit,
            pullRequest: planned.ref.pullRequest,
          },
          repeats: planned.repeats,
          changed: planned.changed.value,
        },
      };

      return await this.checked(
        asked,
        station,
        planned,
        ChangeActor.of(command.actor, station.workspaceId),
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  // The check that is found can be replaced before it answers, as another push writes at the same moment; the request then looks again.
  private async checked(
    asked: IdempotentCreate,
    station: StationView,
    planned: Planned,
    by: ChangeActor,
  ): Promise<ReplayCheckStartedOutcome> {
    for (let attempt = 1; ; attempt++) {
      try {
        const push = await this.pushes.of(station, planned.ref);
        const { earlier, ...found } = await this.answered(asked, station, push);

        if (earlier) {
          return await this.told(earlier, push);
        }

        const outcome = await this.startedOrReused(
          found,
          await this.opened(station),
          planned,
          push,
          by,
        );

        // The same request, sent twice at once, wrote first: its check answers as it does to any later one.
        if (outcome.outcome === 'created' && outcome.replayed) {
          await this.superseding.answersAgain(
            ReplayCheckId.of(outcome.id),
            push,
          );
        }

        return await this.told(outcome, push);
      } catch (error) {
        if (
          !(error instanceof ReplayCheckReplacedError) ||
          attempt >= REPLAY_REVISION_ATTEMPTS
        ) {
          throw error;
        }
        await this.clock.sleep(attempt * REPLAY_REVISION_PAUSE_MS);
      }
    }
  }

  /**
   * What the key already answers. To an older push, a check that was replaced
   * is still the answer. A check that spent a ceiling the line has
   * raised since, or that a later push replaced, is no answer any more: the
   * same request then goes on under a key that follows from that check, so
   * its retries get one new check.
   */
  private async answered(
    asked: IdempotentCreate,
    station: StationView,
    push: AskedPush,
  ): Promise<Asked & { readonly earlier: ResourceCreated | null }> {
    let create = asked;
    let earlier = await lookupIdempotentCreate(this.lookups, create);

    while (earlier?.outcome === 'created') {
      const replaced = await this.replaced(earlier.id);

      if (!replaced && !(await this.outgrown(earlier.id, station))) {
        break;
      }

      const next = {
        ...create,
        key: IdempotencyKey.of(
          this.hash.sha256(`${create.key.value}\n${earlier.id}`),
        ),
      };
      const after = await lookupIdempotentCreate(this.lookups, next);

      if (replaced && push.isOlder && !after) {
        break;
      }

      create = next;
      earlier = after;
    }

    if (earlier?.outcome === 'created') {
      await this.superseding.answersAgain(ReplayCheckId.of(earlier.id), push);
    }

    return { create, again: create !== asked, earlier };
  }

  // Whoever asked for a check that stands beside the newest push's is told so.
  private async told(
    outcome: ReplayCheckStartedOutcome,
    push: AskedPush,
  ): Promise<ReplayCheckStartedOutcome> {
    if (outcome.outcome !== 'created' && outcome.outcome !== 'reused') {
      return outcome;
    }

    const answer = await this.checks.find(ReplayCheckId.of(outcome.id));

    return answer && push.standsBeside(answer)
      ? { ...outcome, pushNote: pushNoteOf(push) }
      : outcome;
  }

  private async replaced(id: string): Promise<boolean> {
    const check = await this.checks.find(ReplayCheckId.of(id));

    return check
      ? this.superseding.wasReplaced(
          check,
          await this.evaluations.toStop(check),
        )
      : false;
  }

  private async outgrown(id: string, station: StationView): Promise<boolean> {
    const check = await this.checks.find(ReplayCheckId.of(id));

    if (!check) {
      return false;
    }

    const { evaluation, baseline } = await this.evaluations.of(check);

    if (evaluation.result !== 'undecided') {
      return false;
    }

    const live = await this.configs.live(station.lineId, station.stationId);

    return live?.threshold
      ? check.outgrownBy(live.threshold, {
          because: evaluation.because,
          baseline,
        })
      : false;
  }

  private async startedOrReused(
    { create, again }: Asked,
    opened: Opened,
    planned: Planned,
    push: AskedPush,
    by: ChangeActor,
  ): Promise<ReplayCheckStartedOutcome> {
    const prepared = await this.prepared(opened, planned);

    if ('outcome' in prepared) {
      return prepared;
    }

    const aim = await this.aimOf(opened.station, planned);
    const refreshed = withRunsToReplay(await this.refreshed(opened, aim));

    if ('outcome' in refreshed) {
      return refreshed;
    }

    const noised = await this.sizedToNoise(refreshed, planned);
    const reused = await this.toReuse.for({
      set: noised.set,
      candidate: prepared.validated.hashes,
      live: prepared.validated.liveHashes,
      repeats: planned.repeats,
    });
    const gated = await this.sized(noised, planned, reused);
    const reusable = await this.reusable(
      gated,
      prepared,
      planned,
      { push, aim, reused },
      (each) => this.evaluations.of(each),
    );

    if (!reusable) {
      const short = await this.shortOf(gated, planned, reused);

      if (short) {
        return short;
      }
    }

    const ref = await this.checkedAs(gated, prepared, push, again);
    const candidate = this.candidateOf(gated, prepared, planned, ref);

    const checkId = ReplayCheckId.of(this.ids.generate());

    if (!reusable) {
      await this.snapshots.kept(candidate);
    }

    try {
      const created = await this.transaction.inTransaction(() =>
        createIdempotently(this.creates, create, async () => {
          if (reusable) {
            await this.superseding.answersAgain(reusable, push);

            return reusable.value;
          }

          return this.startedOnce(gated, prepared, planned, {
            checkId,
            candidate,
            by,
            aim,
            push,
            again,
          });
        }),
      );
      const started =
        created.outcome === 'created' && created.id === checkId.value;

      if (!reusable && !started) {
        await this.snapshots.release(candidate);
      }
      if (started) {
        await this.replayStarted(checkId, by);
      }

      return created.outcome === 'created' && !started && !created.replayed
        ? { outcome: 'reused', id: created.id }
        : created;
    } catch (error) {
      if (!reusable) {
        await this.snapshots.release(candidate);
      }
      throw error;
    }
  }

  // The pull request is left out for a check that is to stand beside the others of it.
  private async checkedAs(
    { set }: Gated,
    { validated }: Prepared,
    push: AskedPush,
    again: boolean,
  ): Promise<PlannedRef> {
    return push.checkedAs({
      again,
      stopsOthers: await this.superseding.stopsOthers(
        CheckedChange.of(validated.hashes, validated.liveHashes),
        set,
        push.ref,
      ),
    });
  }

  private async replayStarted(
    checkId: ReplayCheckId,
    by: ChangeActor,
  ): Promise<void> {
    try {
      await this.replaying.replayOf(checkId, by);
    } catch (error) {
      this.logger.warn(
        { checkId: checkId.value, error },
        'The replay of a new check could not start yet; Spotlight starts it from the check’s start event',
      );
    }
  }

  private async refreshed(
    opened: Opened,
    aim: PatternAim | null,
  ): Promise<Opened> {
    const { set } = opened;

    if (!set || set.isAtGoneStation) {
      return opened;
    }
    try {
      if (!(await this.refreshing.refreshBefore(set.id, aim?.tasks ?? []))) {
        this.logger.info(
          { setId: set.id.value },
          'A replay set was not refreshed; the check replays it as last pinned',
        );
      }

      return { ...opened, set: await this.sets.find(set.id) };
    } catch (error) {
      this.logger.warn(
        { setId: set.id.value, error },
        'A replay set could not be refreshed; the check replays it as last pinned',
      );
    }

    return opened;
  }

  // A maintenance task's pull request for a pattern is checked on the pattern's tasks and per-run signal.
  private async aimOf(
    station: StationView,
    planned: Planned,
  ): Promise<PatternAim | null> {
    const { pullRequest } = planned.ref;

    if (pullRequest === null) {
      return null;
    }

    try {
      const found = await this.aims.ofPullRequest({
        workspaceId: station.workspaceId.value,
        lineId: station.lineId.value,
        stationId: station.stationId.value,
        pullRequest,
      });

      return found && patternAimOf(found);
    } catch (error) {
      this.logger.warn(
        { pullRequest, error },
        'The pattern of a checked pull request could not be read; the check replays the set as for any change',
      );
      return null;
    }
  }

  private async opened(station: StationView): Promise<Opened> {
    const live = await this.configs.live(station.lineId, station.stationId);
    const teamKey = await this.people.teamKey(station.teamId);
    const set = await this.sets.ofStation(station.stationId);
    const address = nonEmpty(teamKey)
      ? StationPath.of(teamKey, station.lineKey, station.key)
      : null;

    if (!live || !address) {
      throw new UnknownStationError(station.key);
    }
    if (!live.threshold) {
      throw new ReplayCheckUnconfiguredError(station.lineKey);
    }

    return { station, address, live, threshold: live.threshold, set };
  }

  // A limit the line leaves unwritten is what the station's A/A noise allows on the set's tasks.
  private async sizedToNoise(gated: Gated, planned: Planned): Promise<Gated> {
    if (!gated.threshold.needsSizing) {
      return gated;
    }

    return {
      ...gated,
      threshold: gated.threshold.sizedOn(gated.set.entries.length, {
        discordance: await this.calibrations.checkDiscordanceOn(gated.set),
        repeats: {
          candidate: planned.repeats,
          seed: baselineRepeatsFor(planned.repeats),
        },
      }),
    };
  }

  private async prepared(
    opened: Opened,
    planned: Planned,
  ): Promise<Prepared | Unprepared> {
    const { station, live } = opened;
    const scored = scoredLive(planned.station, live.block);
    const validated = await this.configs.validate(
      station.lineId,
      station.stationId,
      scored.block,
      planned.line,
      planned.changed.memories,
    );

    if (!validated) {
      throw new UnknownStationError(station.key);
    }
    if (!validated.ok) {
      return { outcome: 'invalid', problems: validated.problems };
    }

    const checked = await this.checkedDependencies(opened, validated, planned);

    if ('outcome' in checked) {
      return checked;
    }

    const { hooks, readings } = checked;

    if (hooks.isEmpty && validated.hashes.runsAs(validated.liveHashes)) {
      return {
        outcome: 'unchanged',
        scoringPinnedToLive: scored.scoringPinnedToLive,
      };
    }

    const starting = await this.plannedHooks.startingAt(station.teamId, {
      lineKey: station.lineKey,
      stationKey: station.key,
    });

    if (hooks.isEmpty && starting.length === 0) {
      return { scored, validated, hooks };
    }

    const hashes = this.hashedWith(
      validated.hashes,
      startingHooksAsPlanned(starting, hooks, readings),
    );
    const liveHashes = this.hashedWith(validated.liveHashes, starting);

    if (hashes.runsAs(liveHashes)) {
      return {
        outcome: 'unchanged',
        scoringPinnedToLive: scored.scoringPinnedToLive,
      };
    }

    return { scored, validated: { ...validated, hashes, liveHashes }, hooks };
  }

  private hashedWith(
    hashes: StationHashes,
    hooks: readonly LiveStartingHook[],
  ): StationHashes {
    const written = canonicalJson(
      Object.fromEntries(
        hooks.map(({ key, written: definition }) => [key, definition]),
      ),
    );

    return StationHashes.of({
      behaviour: this.hash.sha256(`${hashes.behaviour}\n${written}`),
      scoring: hashes.scoring,
    });
  }

  private async checkedDependencies(
    { station, address }: Opened,
    validated: Validated,
    planned: Planned,
  ): Promise<CheckedHooks | Invalid | DependencyChanged> {
    if (planned.changed.isEmpty) {
      return { hooks: ReplayedHooks.none(), readings: [] };
    }

    const readings = await this.plannedHooks.read(
      station.teamId,
      planned.changed.hooks,
    );
    const problems = readings.flatMap((each) => each.problems);

    if (problems.length > 0) {
      return { outcome: 'invalid', problems };
    }

    const facts = await this.dependencies.of(
      {
        workspaceId: station.workspaceId,
        teamId: station.teamId,
        teamKey: address.teamKey,
        lineKey: station.lineKey,
        stationKey: station.key,
      },
      planned.changed.secrets,
      planned.changed.hooks,
      planned.changed.integrations,
    );
    const changed = dependenciesChanged(
      [validated.liveDependsOn, validated.dependsOn],
      planned.changed,
      facts,
      readings.filter((each) => each.replayable).map((each) => each.key),
    );

    return changed.length > 0
      ? { outcome: 'dependency-changed', changed }
      : { hooks: hooksToReplay(planned.changed, facts), readings };
  }

  // A check starts under the line's replay_check ceiling, or one sized from what its plan prices.
  private async sized(
    gated: Gated,
    planned: Planned,
    reused: ReusedReplays | null,
  ): Promise<Gated> {
    const { set, threshold } = gated;

    return {
      ...gated,
      threshold: checkThresholdOf(threshold, {
        price: threshold.ceilingSized
          ? await this.calibrations.priceOf(set, threshold.ceiling.currency)
          : null,
        repeats: planned.repeats,
        ...checkReplaysOf({
          setRuns: set.runs,
          reused,
          repeats: planned.repeats,
        }),
      }),
    };
  }

  // A check that could not compare enough tasks would end undecided after spending its ceiling.
  private async shortOf(
    { set, threshold }: Gated,
    planned: Planned,
    reused: ReusedReplays | null,
  ): Promise<CheckCeilingTooLow | null> {
    const { ceiling } = threshold;
    const replays = checkReplaysOf({
      setRuns: set.runs,
      reused,
      repeats: planned.repeats,
    });

    if (replays.tasks === 0) {
      return null;
    }

    const price = await this.calibrations.priceOf(set, ceiling.currency);
    const runs = {
      tasks: replays.tasks,
      repeats: planned.repeats,
      baselineRepeats: replays.baselineRepeats,
    };
    const perSession = price?.kind === 'priced' ? price.judging : null;
    const needed = checkShortfallOf({
      ceiling,
      perRun: perRunOf(price),
      perSession,
      ...runs,
    });

    return (
      needed && {
        outcome: 'ceiling-too-low',
        ceiling,
        needed,
        judging: checkJudgingOf({ perSession, ...runs }),
        raise: threshold.raiseTo(needed),
      }
    );
  }

  private async reusable(
    gated: Gated,
    { validated }: Prepared,
    planned: Planned,
    {
      push,
      aim,
      reused,
    }: {
      readonly push: AskedPush;
      readonly aim: PatternAim | null;
      readonly reused: ReusedReplays | null;
    },
    evaluated: (check: ReplayCheck) => Promise<EvaluatedCheck>,
  ): Promise<ReplayCheckId | null> {
    const { set, threshold } = gated;
    const setEntries = set.digestOfEntries((text) => this.hash.sha256(text));
    const change = CheckedChange.of(validated.hashes, validated.liveHashes);
    const earlier = await this.checks.ofChange(gated.station.stationId, change);

    for (const each of [...earlier].reverse()) {
      const found = await evaluated(each);

      if (
        each.reusableFor(
          change,
          set.id,
          setEntries,
          threshold,
          planned.repeats,
          found.evaluation.result,
          planned.ref,
          reused,
          aim,
        ) &&
        (push.isOlder || !(await this.superseding.wasReplaced(each, found)))
      ) {
        return each.id;
      }
    }

    return null;
  }

  private candidateOf(
    gated: Gated,
    { scored, validated, hooks }: Prepared,
    planned: Planned,
    ref: PlannedRef,
  ): Candidate {
    return Candidate.plan({
      id: CandidateId.of(this.ids.generate()),
      station: gated.station,
      address: gated.address,
      block: StationBlock.of(scored.block),
      fingerprint: validated.fingerprint,
      hashes: validated.hashes,
      scoring: validated.scoring,
      changedFrom: validated.changedFrom,
      ref,
      line: planned.line,
      hooks,
      memories: planned.changed.memories,
      at: this.clock.now(),
    });
  }

  // The locked set lets one request at a time start a check. One that waited for another looks again, and answers the check that the other started for the same change. It then holds the set, so it reads no journals of a pattern's runs.
  private async startedOnce(
    gated: Gated,
    prepared: Prepared,
    planned: Planned,
    made: {
      readonly checkId: ReplayCheckId;
      readonly candidate: Candidate;
      readonly by: ChangeActor;
      readonly aim: PatternAim | null;
      readonly push: AskedPush;
      readonly again: boolean;
    },
  ): Promise<string> {
    const set = await this.sets.locked(gated.set.id);

    if (!set) {
      throw new UnknownReplaySetError(gated.set.id.value);
    }

    set.stillAtItsStation();

    const { scored, validated } = prepared;
    const { push, aim } = made;
    const { pullRequest } = push.ref;
    const ofPullRequest =
      pullRequest === null
        ? []
        : await this.checks.ofPullRequest(gated.station.stationId, pullRequest);
    const ref = await this.checkedAs(
      { ...gated, set },
      prepared,
      push,
      made.again,
    );

    // Another check started or ended since it read which push is the newest: it looks again.
    if (
      push.isOutdatedBy(ofPullRequest) ||
      !(made.candidate.ref?.equals(ref) ?? false)
    ) {
      throw new ReplayCheckReplacedError(made.checkId.value);
    }

    const reused = await this.toReuse.for({
      set,
      candidate: validated.hashes,
      live: validated.liveHashes,
      repeats: planned.repeats,
    });
    const already = await this.reusable(
      { ...gated, set },
      prepared,
      planned,
      { push, aim, reused },
      (each) => this.evaluations.toStop(each),
    );

    const change = CheckedChange.of(validated.hashes, validated.liveHashes);

    if (already) {
      // It holds the set, so it stops no other check here: it looks again, and finds this one before it takes the set.
      if (
        push.isNewest &&
        (await this.superseding.stopsOthers(change, set, push.ref))
      ) {
        throw new ReplayCheckReplacedError(already.value);
      }

      return already.value;
    }

    const earlier = await this.checks.ofChange(gated.station.stationId, change);
    const check = ReplayCheck.start({
      id: made.checkId,
      station: set.station,
      stationKey: gated.station.key,
      setId: set.id,
      setEntries: set.digestOfEntries((text) => this.hash.sha256(text)),
      attempt: ReplayCheck.nextAttemptAfter(earlier, change),
      candidateId: made.candidate.id,
      setRuns: set.runs,
      replayId: ReplayId.of(this.ids.generate()),
      reused,
      ref,
      liveFingerprint: validated.changedFrom.from,
      candidateFingerprint: validated.fingerprint,
      liveHashes: validated.liveHashes,
      candidateHashes: validated.hashes,
      threshold: gated.threshold,
      repeats: planned.repeats,
      scoringPinnedToLive: scored.scoringPinnedToLive,
      aim,
      createdAt: ReplayCheck.startsAfter(
        ref.pullRequest === null ? [] : ofPullRequest,
        this.clock.now(),
      ),
      by: made.by,
    });

    await this.checks.add(check);

    return check.id.value;
  }
}
