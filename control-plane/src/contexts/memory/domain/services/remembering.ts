import {
  MAX_FORGET_REASON,
  MemoryProposal,
} from '@memory/domain/entities/memory-proposal.entity';
import { InvalidMemoryError } from '@memory/domain/exceptions/invalid-memory.error';
import { NotAllowedAsOfPastTimeError } from '@memory/domain/exceptions/not-allowed-as-of-past-time.error';
import { notAllowedWithoutMemories } from '@memory/domain/services/run-memory-use';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryPath } from '@memory/domain/value-objects/memory-path.vo';
import type { MemoryProposalId } from '@memory/domain/value-objects/memory-proposal-id.vo';
import { MemoryProvenance } from '@memory/domain/value-objects/memory-provenance.vo';
import {
  type MemoryScopeLevel,
  parseMemoryScopeLevel,
} from '@memory/domain/value-objects/memory-scope-level';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import type { StationContext } from '@memory/domain/value-objects/run-context';
import type { StandingMemory } from '@memory/domain/value-objects/standing-memory.vo';
import { cut } from '@shared-kernel/domain/cut';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

const REMEMBERING_STEP = 'remember';

const DEFAULT_SCOPE: MemoryScopeLevel = 'line';

interface RememberedStep {
  readonly index: number;
  readonly kind: string;
}

export interface Remembered {
  readonly body: string;
  readonly scope: string | null;
  readonly paths: readonly string[];
}

export interface RememberedInRun {
  readonly runContext: StationContext;
  readonly steps: readonly RememberedStep[];
  readonly cited: readonly number[];
}

/** From a note in which a person of the team told an agent something on a task. */
export interface TaughtByNote {
  readonly runContext: StationContext;
  readonly note: number;
}

export type RememberedAt = RememberedInRun | TaughtByNote;

interface Located {
  readonly repository: Repository;
  readonly path: MemoryPath | null;
}

const citedStep = (at: RememberedInRun): number => {
  const cited = new Set(at.cited);
  const remembering = at.steps.filter(
    (each) => each.kind === REMEMBERING_STEP && !cited.has(each.index),
  );
  const step =
    itemAt(remembering, remembering.length - 1) ??
    itemAt(at.steps, at.steps.length - 1);

  if (!step) {
    throw new InvalidMemoryError(
      'cites a step of its run, and this run has no steps yet',
    );
  }

  return step.index;
};

const checkedOut = (runContext: StationContext): string =>
  runContext.repositories.map((each) => each.name).join(', ') || 'none';

const located = (raw: string, runContext: StationContext): Located => {
  const [folder, ...rest] = raw
    .replaceAll('\\', '/')
    .split('/')
    .filter(Boolean);
  const matching = runContext.repositories.filter(
    (each) => each.name === folder,
  );
  const repository = firstOf(matching);

  if (!repository || matching.length > 1) {
    throw new InvalidMemoryError(
      `is only about paths inside a repository its run checked out (${checkedOut(runContext)}), not ${raw}`,
    );
  }

  return {
    repository,
    path: rest.length > 0 ? MemoryPath.of(rest.join('/')) : null,
  };
};

const saysWhere = ({ scope, paths }: Remembered): boolean =>
  nonEmpty(scope?.trim()) || paths.some((each) => each.trim());

const scopeOf = (
  remembered: Remembered,
  runContext: StationContext,
): MemoryScope => {
  const scope = remembered.scope?.trim();
  const level = parseMemoryScopeLevel(!nonEmpty(scope) ? DEFAULT_SCOPE : scope);
  const places = remembered.paths
    .filter((each) => each.trim())
    .map((each) => located(each, runContext));
  const repository = firstOf(places)?.repository ?? null;

  if (
    repository &&
    places.some((each) => !each.repository.equals(repository))
  ) {
    throw new InvalidMemoryError('is about paths of one repository at a time');
  }

  return MemoryScope.of({
    teamId: runContext.teamId,
    lineId: level === 'team' ? null : runContext.lineId,
    stationId: level === 'station' ? runContext.stationId : null,
    repository,
    paths: places.flatMap((each) => (each.path ? [each.path] : [])),
  });
};

export class Remembering {
  private constructor(
    readonly taskId: TaskId,
    private readonly runId: RunId,
  ) {}

  static of(input: {
    taskId: TaskId | null;
    runId: RunId;
    asOf: Date | null;
    isolated: boolean;
    trial: boolean;
  }): Remembering {
    notAllowedWithoutMemories(input, 'remember anything for the team');

    if (input.asOf !== null) {
      throw new NotAllowedAsOfPastTimeError('remember anything for the team');
    }

    if (!input.taskId) {
      throw new InvalidMemoryError(
        'is remembered from the run of a task, or in a chat of a named agent from what a person answered on a task. For anything else, ask the person to add it to the team’s memory files',
      );
    }

    return new Remembering(input.taskId, input.runId);
  }

  proposalOf(input: {
    id: MemoryProposalId;
    remembered: Remembered;
    /** What it takes the place of, whose scope it keeps unless it names one. */
    replaced?: StandingMemory | null;
    at: RememberedAt;
    now: Date;
  }): MemoryProposal {
    const { id, remembered, replaced, at, now } = input;

    return MemoryProposal.remembering({
      id,
      body: MemoryBody.of(remembered.body),
      scope:
        replaced && !saysWhere(remembered)
          ? replaced.scope
          : scopeOf(remembered, at.runContext),
      provenance: this.provenanceOf(at),
      recordedAt: now,
    });
  }

  forgettingOf(input: {
    id: MemoryProposalId;
    memory: StandingMemory;
    because: string;
    at: RememberedAt;
    now: Date;
  }): MemoryProposal {
    const { id, memory, at, now } = input;

    if (!memory.standsNow || !memory.isTeams(at.runContext.teamId)) {
      throw new InvalidMemoryError(
        `is forgotten only while it stands in the run's team, and ${memory.key.value} does not`,
      );
    }

    return MemoryProposal.forgetting({
      id,
      forgotten: memory,
      reason: input.because,
      provenance: this.provenanceOf(at),
      recordedAt: now,
    });
  }

  /** The proposal to forget what a new memory takes the place of. */
  replacedBy(
    next: MemoryProposal,
    input: {
      id: MemoryProposalId;
      memory: StandingMemory;
      at: RememberedAt;
      now: Date;
    },
  ): MemoryProposal {
    return this.forgettingOf({
      ...input,
      because: cut(`Replaced by: ${next.body.value}`, MAX_FORGET_REASON),
    });
  }

  private provenanceOf(at: RememberedAt): MemoryProvenance {
    return MemoryProvenance.of({
      taskId: this.taskId,
      runId: this.runId,
      ...('note' in at
        ? { steps: [], notes: [at.note] }
        : { steps: [citedStep(at)], notes: [] }),
    });
  }
}
