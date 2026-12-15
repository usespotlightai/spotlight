import type { PatternSignalsPort } from '@replays/application/ports/pattern-signals.port';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import {
  heldOutGateOf,
  patternGateOf,
} from '@replays/domain/services/pattern-gate';
import {
  type PatternDrop,
  patternDropOf,
  type SignalledRun,
} from '@replays/domain/services/pattern-recurrence';
import { agentStarted } from '@replays/domain/services/started-runs';
import type { PatternGate } from '@replays/domain/value-objects/candidate-proof';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { ReplayOutcome } from '@replays/domain/value-objects/replay-outcome.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

const outcomeIn =
  (outcomes: readonly ReplayOutcome[]) =>
  (replayId: ReplayId): ReplayOutcome | null =>
    outcomes.find((each) => each.id.equals(replayId)) ?? null;

// The ended runs of a search's replays, scored on the per-run signal of the pattern it aims at, or on the judge's marks of its claim; a run that left nothing to tell, or whose agent never started, is left out.
export class SignalledReplays {
  constructor(
    private readonly signals: PatternSignalsPort,
    private readonly logger: LoggerPort,
  ) {}

  /**
   * Null when the runs could not be scored now; the caller tries again later.
   * against: the live config's replay a candidate's replay is compared with,
   * task by task, where the signal compares.
   */
  async of(
    search: Search,
    replay: ReplayOutcome | null,
    against: ReplayOutcome | null = null,
  ): Promise<readonly SignalledRun[] | null> {
    const { aim } = search;
    const ranOf = (outcome: ReplayOutcome | null) =>
      (outcome?.entries ?? [])
        .filter((each) => each.hasEnded && agentStarted(each))
        .flatMap((each) =>
          each.run !== null ? [{ run: each.run, taskId: each.taskId }] : [],
        );
    const started = (replay?.entries ?? []).filter(
      (each) => each.hasEnded && agentStarted(each),
    );
    const ran = ranOf(replay);
    const compared = against && ranOf(against);

    if (aim === null || ran.length === 0) {
      return [];
    }
    // A run whose marks are still due tells nothing yet, as a run the judge has not judged.
    if (aim.judgedClaim !== null) {
      return started.flatMap((each) =>
        each.claimShown !== null
          ? [{ taskId: each.taskId, shown: each.claimShown }]
          : [],
      );
    }

    try {
      const scored = await this.signals.scored({
        workspaceId: search.workspaceId.value,
        teamId: search.teamId.value,
        code: aim.code,
        runs: ran.map((each) => ({
          runId: each.run.value,
          taskId: each.taskId.value,
          ...(compared
            ? {
                against: compared
                  .filter((other) => other.taskId.equals(each.taskId))
                  .map((other) => other.run.value),
              }
            : {}),
        })),
      });

      return ran.flatMap((each) => {
        const signal = scored.get(each.run.value);

        return signal === 'shown' || signal === 'clear'
          ? [{ taskId: each.taskId, shown: signal === 'shown' }]
          : [];
      });
    } catch (error) {
      this.logger.warn(
        { err: error, searchId: search.id.value },
        'The runs of a pattern search could not be scored on its signal. Spotlight tries again later.',
      );

      return null;
    }
  }

  /**
   * How far each candidate cut the pattern against the seed on the pattern's
   * tasks both replayed: on its held-out replay once that holds a pattern
   * task, else on its searched replay. Null when the runs could not be scored now.
   */
  async dropsOf(
    search: Search,
    outcomes: readonly ReplayOutcome[],
  ): Promise<ReadonlyMap<string, PatternDrop> | null> {
    const { aim } = search;

    if (aim === null) {
      return new Map();
    }

    const outcomeOf = outcomeIn(outcomes);
    const seedOutcome = outcomeOf(search.seed.replay.replayId);
    const signalledOf = (replayId: ReplayId) =>
      this.of(search, outcomeOf(replayId), seedOutcome);
    const seed = await this.of(search, seedOutcome);
    const drops = new Map<string, PatternDrop>();

    if (seed === null) {
      return null;
    }

    for (const proposal of search.proposals) {
      const heldOut = search.heldOut.find((each) =>
        each.candidateId.equals(proposal.candidateId),
      );
      const searched = await signalledOf(proposal.replay.replayId);
      const held = heldOut ? await signalledOf(heldOut.replay.replayId) : [];

      if (searched === null || held === null) {
        return null;
      }

      const heldDrop = patternDropOf(aim, seed, held);

      // Held-out tasks decide once they hold a pattern task; the split may leave them none.
      drops.set(
        proposal.candidateId.value,
        heldDrop.tasks > 0 ? heldDrop : patternDropOf(aim, seed, searched),
      );
    }

    return drops;
  }

  /**
   * For a pattern search's pick: how far each candidate's searched replay cut
   * the pattern (the screen), and gate (a) on its replay of the new gate tasks
   * when the search gated on them, else on its held-out replay: of every
   * held-out task for a station-wide pattern, of its own held-out tasks for a
   * task-bound one at a quiet station. Null when the runs could not be scored
   * now.
   */
  async gatesOf(
    search: Search,
    outcomes: readonly ReplayOutcome[],
  ): Promise<{
    readonly screens: ReadonlyMap<string, PatternDrop>;
    readonly gates: ReadonlyMap<string, PatternGate>;
  } | null> {
    const { aim } = search;
    const screens = new Map<string, PatternDrop>();
    const gates = new Map<string, PatternGate>();

    if (aim === null) {
      return { screens, gates };
    }

    const outcomeOf = outcomeIn(outcomes);
    const seedOutcome = outcomeOf(search.seed.replay.replayId);
    const { gate } = search;
    const gateSeedOutcome = gate?.seed ? outcomeOf(gate.seed.replayId) : null;
    // A candidate's replay is compared with the live config's replay of the same tasks: of the gate tasks on a gate, else the seed.
    const signalledOf = (replayId: ReplayId, against: ReplayOutcome | null) =>
      this.of(search, outcomeOf(replayId), against);
    const seed = await this.of(search, seedOutcome);
    const gateSeed = gateSeedOutcome
      ? await this.of(search, gateSeedOutcome)
      : [];

    if (seed === null || gateSeed === null) {
      return null;
    }

    const onNewTasks = gate?.hasReplayed ? gate : null;
    const gating = onNewTasks
      ? {
          tasks: {
            isPatternTask: (task: TaskId) => onNewTasks.isGateTask(task),
          },
          seed: gateSeed,
          bar: onNewTasks.bar,
        }
      : heldOutGateOf({
          aim,
          heldOut: search.split.heldOut.map((each) => each.taskId),
          seed,
          repeats: search.budget.repeats,
          candidates: search.heldOut.length,
        });
    const gatedReplays = onNewTasks?.replays ?? search.heldOut;

    for (const proposal of search.proposals) {
      const gated = gatedReplays.find((each) =>
        each.candidateId.equals(proposal.candidateId),
      );
      const searched = await signalledOf(proposal.replay.replayId, seedOutcome);
      const held = gated
        ? await signalledOf(
            gated.replay.replayId,
            onNewTasks ? gateSeedOutcome : seedOutcome,
          )
        : [];

      if (searched === null || held === null) {
        return null;
      }

      screens.set(
        proposal.candidateId.value,
        patternDropOf(aim, seed, searched),
      );
      gates.set(
        proposal.candidateId.value,
        patternGateOf({
          aim,
          seed,
          searched,
          heldOut: held,
          candidates: gatedReplays.length,
          gate: gating,
        }),
      );
    }

    return { screens, gates };
  }
}
