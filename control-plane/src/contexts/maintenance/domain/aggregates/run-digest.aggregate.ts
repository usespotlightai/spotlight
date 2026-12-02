import { InvalidRunDigestError } from '@maintenance/domain/exceptions/invalid-run-digest.error';
import { DIGEST_PART_SHAPES } from '@maintenance/domain/value-objects/digest-shape';
import type { SpentCost } from '@maintenance/domain/value-objects/run-trail';
import type { SetupTime } from '@maintenance/domain/value-objects/setup-time';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const LOOP_LENGTH = 3;

export const DIGEST_LIMITS = {
  failures: 20,
  tool: 200,
  command: 80,
  errorKind: 120,
  errorLine: 200,
  output: 600,
  loops: 20,
  input: 300,
  inputKey: 300,
  setupSteps: 10,
  setupStep: 80,
  earlyReads: 30,
  readTarget: 300,
  wastedLookups: 20,
  lookupExample: 200,
} as const;

export const EARLY_READ_KINDS = ['read', 'search'] as const;

export type EarlyReadKind = (typeof EARLY_READ_KINDS)[number];

export const RUN_DIGEST_STATES = [
  'digested',
  'unreadable',
  'undigestible',
] as const;

export type RunDigestState = (typeof RUN_DIGEST_STATES)[number];

export interface ToolFailure {
  readonly tool: string;
  readonly command: string | null;
  readonly errorKind: string;
  readonly errorLine: string;
  readonly calls: number;
  readonly at: Date;
  readonly output: string | null;
  readonly stepsAfter: number;
  readonly costAfter: SpentCost | null;
}

export interface ToolLoop {
  readonly tool: string;
  readonly command: string | null;
  readonly input: string | null;
  readonly inputKey: string;
  readonly occurrences: number;
  readonly longest: number;
  readonly calls: number;
  readonly at: Date;
  readonly cost: SpentCost | null;
}

export interface EarlyRead {
  readonly kind: EarlyReadKind;
  readonly tool: string;
  readonly target: string;
  readonly calls: number;
  readonly firstStep: number;
}

export interface EarlyReads {
  readonly reads: readonly EarlyRead[];
  readonly droppedReads: number;
  readonly calls: number;
  readonly cost: SpentCost | null;
  readonly changed: boolean;
}

export interface WastedLookup {
  readonly lookupKind: EarlyReadKind;
  readonly lookupTool: string;
  readonly lookupTarget: string;
  readonly lookupStep: number;
  readonly laterTool: string;
  readonly laterKey: string | null;
  readonly laterStep: number;
  readonly calls: number;
  readonly cost: SpentCost | null;
  readonly example: string;
}

export interface WastedLookups {
  readonly pairs: readonly WastedLookup[];
  readonly droppedPairs: number;
}

export interface RunDigestParts {
  readonly runId: RunId;
  readonly attempt: number;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly taskId: TaskId;
  readonly recordedAt: Date;
  readonly state: RunDigestState;
  readonly shape: number;
  readonly failures: readonly ToolFailure[];
  readonly droppedKinds: number;
  readonly loops: readonly ToolLoop[];
  readonly droppedLoopKinds: number;
  readonly setup: SetupTime | null;
  readonly earlyReads: EarlyReads | null;
  readonly wastedLookups: WastedLookups | null;
  readonly digestedAt: Date;
}

export interface RunAttempt {
  readonly runId: RunId;
  readonly attempt: number;
}

export interface StoredRunDigest extends RunAttempt {
  readonly state: RunDigestState;
  readonly shape: number;
  readonly version: number;
}

export const isCurrentDigest = (
  stored: StoredRunDigest,
  shape: number,
): boolean => stored.state === 'digested' && stored.shape >= shape;

export const runDigestKeyOf = (runId: RunId, attempt: number): string =>
  `${runId.value}:${attempt}`;

export const toolFailureKeyOf = (failure: {
  readonly tool: string;
  readonly command: string | null;
  readonly errorKind: string;
}): string =>
  JSON.stringify([failure.tool, failure.command, failure.errorKind]);

export const toolLoopKeyOf = (loop: {
  readonly tool: string;
  readonly inputKey: string;
}): string => JSON.stringify([loop.tool, loop.inputKey]);

// The programs that search the content of files from the shell, named as a search records its tool.
export const SHELL_CONTENT_SEARCHES = ['grep', 'rg', 'git grep'] as const;

export type ShellContentSearch = (typeof SHELL_CONTENT_SEARCHES)[number];

// The Grep tool searches the content of files as grep, rg and git grep do from the shell. A search of the same text keeps one key, whichever of them ran it, and the key the Grep tool always had.
const CONTENT_SEARCH_TOOL = 'Grep';

const isShellContentSearch = (tool: string): tool is ShellContentSearch =>
  (SHELL_CONTENT_SEARCHES as readonly string[]).includes(tool);

const searchKeyToolOf = (tool: string): string =>
  isShellContentSearch(tool) ? CONTENT_SEARCH_TOOL : tool;

const earlyReadKeyPartsOf = (read: {
  readonly kind: EarlyReadKind;
  readonly tool: string;
  readonly target: string;
}): string[] =>
  read.kind === 'read'
    ? [read.kind, read.target]
    : [read.kind, searchKeyToolOf(read.tool), read.target];

export type KeyedEarlyRead =
  | { readonly kind: 'read'; readonly target: string }
  | { readonly kind: 'search'; readonly tool: string; readonly target: string };

const keyPartsOf = (key: string): readonly unknown[] => {
  try {
    const parsed: unknown = JSON.parse(key);

    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

export const earlyReadOfKey = (key: string): KeyedEarlyRead | null => {
  const [kind, first, second] = keyPartsOf(key);

  if (kind === 'read' && typeof first === 'string' && second === undefined) {
    return { kind, target: first };
  }

  if (
    kind === 'search' &&
    typeof first === 'string' &&
    typeof second === 'string'
  ) {
    return { kind, tool: first, target: second };
  }

  return null;
};

export const earlyReadKeyOf = (read: {
  readonly kind: EarlyReadKind;
  readonly tool: string;
  readonly target: string;
}): string => JSON.stringify(earlyReadKeyPartsOf(read));

const lookupOfPair = (
  pair: WastedLookup,
): {
  readonly kind: EarlyReadKind;
  readonly tool: string;
  readonly target: string;
} => ({
  kind: pair.lookupKind,
  tool: pair.lookupTool,
  target: pair.lookupTarget,
});

export const wastedLookupKeyOf = (pair: WastedLookup): string =>
  JSON.stringify([
    ...earlyReadKeyPartsOf(lookupOfPair(pair)),
    pair.laterTool,
    pair.laterKey,
  ]);

const named = (text: string, most: number): boolean =>
  nonEmpty(text.trim()) && text.length <= most;

const counted = (count: number, least: number): boolean =>
  Number.isSafeInteger(count) && count >= least;

const isCost = (cost: SpentCost | null): boolean =>
  cost === null ||
  (Number.isFinite(cost.amount) &&
    cost.amount >= 0 &&
    nonEmpty(cost.currency.trim()));

const loopFits = (loop: ToolLoop): boolean =>
  named(loop.tool, DIGEST_LIMITS.tool) &&
  (loop.command === null || named(loop.command, DIGEST_LIMITS.command)) &&
  (loop.input === null || named(loop.input, DIGEST_LIMITS.input)) &&
  loop.inputKey.length <= DIGEST_LIMITS.inputKey &&
  counted(loop.occurrences, 1) &&
  counted(loop.longest, LOOP_LENGTH) &&
  counted(loop.calls, loop.longest) &&
  loop.calls >= loop.occurrences * LOOP_LENGTH &&
  loop.calls <= loop.longest * loop.occurrences &&
  !Number.isNaN(loop.at.getTime()) &&
  isCost(loop.cost);

const fits = (failure: ToolFailure): boolean =>
  named(failure.tool, DIGEST_LIMITS.tool) &&
  (failure.command === null || named(failure.command, DIGEST_LIMITS.command)) &&
  named(failure.errorKind, DIGEST_LIMITS.errorKind) &&
  named(failure.errorLine, DIGEST_LIMITS.errorLine) &&
  (failure.output === null || named(failure.output, DIGEST_LIMITS.output)) &&
  counted(failure.calls, 1) &&
  counted(failure.stepsAfter, 0) &&
  !Number.isNaN(failure.at.getTime()) &&
  isCost(failure.costAfter);

const readFits = (read: EarlyRead): boolean =>
  EARLY_READ_KINDS.includes(read.kind) &&
  named(read.tool, DIGEST_LIMITS.tool) &&
  named(read.target, DIGEST_LIMITS.readTarget) &&
  counted(read.calls, 1) &&
  counted(read.firstStep, 0);

const earlyReadsFit = (early: EarlyReads): boolean =>
  early.reads.length <= DIGEST_LIMITS.earlyReads &&
  counted(early.droppedReads, 0) &&
  (early.droppedReads === 0 ||
    early.reads.length === DIGEST_LIMITS.earlyReads) &&
  early.reads.every(readFits) &&
  new Set(early.reads.map(earlyReadKeyOf)).size === early.reads.length &&
  counted(early.calls, 0) &&
  early.reads.every((each) => each.calls <= early.calls) &&
  isCost(early.cost) &&
  typeof early.changed === 'boolean';

const pairFits = (pair: WastedLookup): boolean =>
  EARLY_READ_KINDS.includes(pair.lookupKind) &&
  named(pair.lookupTool, DIGEST_LIMITS.tool) &&
  named(pair.lookupTarget, DIGEST_LIMITS.readTarget) &&
  counted(pair.lookupStep, 0) &&
  named(pair.laterTool, DIGEST_LIMITS.tool) &&
  (pair.laterKey === null || named(pair.laterKey, DIGEST_LIMITS.inputKey)) &&
  counted(pair.laterStep, pair.lookupStep + 1) &&
  counted(pair.calls, 1) &&
  isCost(pair.cost) &&
  named(pair.example, DIGEST_LIMITS.lookupExample);

const wastedLookupsFit = (wasted: WastedLookups): boolean =>
  wasted.pairs.length <= DIGEST_LIMITS.wastedLookups &&
  counted(wasted.droppedPairs, 0) &&
  (wasted.droppedPairs === 0 ||
    wasted.pairs.length === DIGEST_LIMITS.wastedLookups) &&
  wasted.pairs.every(pairFits) &&
  new Set(wasted.pairs.map((each) => earlyReadKeyOf(lookupOfPair(each))))
    .size === wasted.pairs.length;

const timed = (setup: SetupTime): boolean =>
  counted(setup.setupMs, 0) &&
  counted(setup.wallMs, 1) &&
  setup.setupMs <= setup.wallMs &&
  setup.steps.length <= DIGEST_LIMITS.setupSteps &&
  setup.steps.every(
    (step) => named(step.name, DIGEST_LIMITS.setupStep) && counted(step.ms, 1),
  ) &&
  new Set(setup.steps.map((step) => step.name)).size === setup.steps.length;

export class RunDigest implements RunDigestParts {
  private constructor(
    readonly runId: RunId,
    readonly attempt: number,
    readonly workspaceId: WorkspaceId,
    readonly teamId: TeamId,
    readonly taskId: TaskId,
    readonly recordedAt: Date,
    readonly state: RunDigestState,
    readonly shape: number,
    readonly failures: readonly ToolFailure[],
    readonly droppedKinds: number,
    readonly loops: readonly ToolLoop[],
    readonly droppedLoopKinds: number,
    readonly setup: SetupTime | null,
    readonly earlyReads: EarlyReads | null,
    readonly wastedLookups: WastedLookups | null,
    readonly digestedAt: Date,
    readonly version: number,
  ) {}

  static of(parts: RunDigestParts): RunDigest {
    return RunDigest.restored({ ...parts, version: 0 });
  }

  static restored(
    parts: RunDigestParts & { readonly version: number },
  ): RunDigest {
    if (!counted(parts.version, 0)) {
      throw new InvalidRunDigestError('has a version of 0 or more');
    }

    if (!counted(parts.attempt, 1) || !counted(parts.shape, 1)) {
      throw new InvalidRunDigestError(
        'belongs to an attempt from 1 and has a shape from 1',
      );
    }

    if (
      parts.state !== 'digested' &&
      (parts.failures.length > 0 ||
        parts.setup !== null ||
        parts.loops.length > 0 ||
        parts.earlyReads !== null ||
        parts.wastedLookups !== null)
    ) {
      throw new InvalidRunDigestError(
        'keeps no failed tool calls, no setup time, no loops, no early reads and no wasted lookups when it could not read the attempt',
      );
    }

    if (
      (parts.wastedLookups !== null) !==
      (parts.state === 'digested' &&
        parts.shape >= DIGEST_PART_SHAPES.wastedLookups)
    ) {
      throw new InvalidRunDigestError(
        `keeps its wasted lookups exactly when it read the attempt at shape ${DIGEST_PART_SHAPES.wastedLookups} or later`,
      );
    }

    if (
      parts.wastedLookups !== null &&
      !wastedLookupsFit(parts.wastedLookups)
    ) {
      throw new InvalidRunDigestError(
        `keeps at most ${DIGEST_LIMITS.wastedLookups} wasted lookups with one pair for each lookup, drops pairs only once it keeps ${DIGEST_LIMITS.wastedLookups}, names each lookup and later call within their limits, puts the later call after the lookup with at least one call between them, quotes an example line, and spends no negative cost`,
      );
    }

    if (
      (parts.earlyReads !== null) !==
      (parts.state === 'digested' &&
        parts.shape >= DIGEST_PART_SHAPES.earlyReads)
    ) {
      throw new InvalidRunDigestError(
        `keeps its early reads exactly when it read the attempt at shape ${DIGEST_PART_SHAPES.earlyReads} or later`,
      );
    }

    if (parts.earlyReads !== null && !earlyReadsFit(parts.earlyReads)) {
      throw new InvalidRunDigestError(
        `keeps at most ${DIGEST_LIMITS.earlyReads} kinds of early reads once each, drops kinds only once it keeps ${DIGEST_LIMITS.earlyReads}, names each within its limits with at least one call and the step that first made it, counts no read in more calls than it made before the first change, and spends no negative cost`,
      );
    }

    if (parts.setup !== null && parts.shape < DIGEST_PART_SHAPES.setup) {
      throw new InvalidRunDigestError(
        `keeps a setup time only from shape ${DIGEST_PART_SHAPES.setup}`,
      );
    }

    if (parts.setup !== null && !timed(parts.setup)) {
      throw new InvalidRunDigestError(
        `times its setup within a wall time of at least 1 ms, and names at most ${DIGEST_LIMITS.setupSteps} setup steps once each, each within ${DIGEST_LIMITS.setupStep} characters and of at least 1 ms`,
      );
    }

    if (parts.failures.length > DIGEST_LIMITS.failures) {
      throw new InvalidRunDigestError(
        `keeps at most ${DIGEST_LIMITS.failures} kinds of failed tool calls`,
      );
    }

    if (
      !counted(parts.droppedKinds, 0) ||
      (parts.droppedKinds > 0 && parts.failures.length < DIGEST_LIMITS.failures)
    ) {
      throw new InvalidRunDigestError(
        `counts the kinds of failed tool calls it drops, and drops kinds only once it keeps ${DIGEST_LIMITS.failures}`,
      );
    }

    if (!parts.failures.every(fits)) {
      throw new InvalidRunDigestError(
        'names the tool, error kind and error line of each failed call within their limits, counts at least one call, and spends no negative steps or cost after it',
      );
    }

    if (
      new Set(parts.failures.map(toolFailureKeyOf)).size !==
      parts.failures.length
    ) {
      throw new InvalidRunDigestError(
        'counts each kind of failed tool call once',
      );
    }

    if (parts.loops.length > 0 && parts.shape < DIGEST_PART_SHAPES.loops) {
      throw new InvalidRunDigestError(
        `keeps loops only from shape ${DIGEST_PART_SHAPES.loops}`,
      );
    }

    if (parts.loops.length > DIGEST_LIMITS.loops) {
      throw new InvalidRunDigestError(
        `keeps at most ${DIGEST_LIMITS.loops} kinds of loops`,
      );
    }

    if (
      !counted(parts.droppedLoopKinds, 0) ||
      (parts.droppedLoopKinds > 0 && parts.loops.length < DIGEST_LIMITS.loops)
    ) {
      throw new InvalidRunDigestError(
        `counts the kinds of loops it drops, and drops kinds only once it keeps ${DIGEST_LIMITS.loops}`,
      );
    }

    if (!parts.loops.every(loopFits)) {
      throw new InvalidRunDigestError(
        `names the tool and input of each loop within their limits, counts loops of ${LOOP_LENGTH} or more calls, and spends no negative cost in them`,
      );
    }

    if (new Set(parts.loops.map(toolLoopKeyOf)).size !== parts.loops.length) {
      throw new InvalidRunDigestError('counts each kind of loop once');
    }

    return new RunDigest(
      parts.runId,
      parts.attempt,
      parts.workspaceId,
      parts.teamId,
      parts.taskId,
      parts.recordedAt,
      parts.state,
      parts.shape,
      parts.failures.map((each) => ({
        ...each,
        costAfter: each.costAfter && { ...each.costAfter },
      })),
      parts.droppedKinds,
      parts.loops.map((each) => ({
        ...each,
        cost: each.cost && { ...each.cost },
      })),
      parts.droppedLoopKinds,
      parts.setup && {
        ...parts.setup,
        steps: parts.setup.steps.map((each) => ({ ...each })),
      },
      parts.earlyReads && {
        ...parts.earlyReads,
        reads: parts.earlyReads.reads.map((each) => ({ ...each })),
        cost: parts.earlyReads.cost && { ...parts.earlyReads.cost },
      },
      parts.wastedLookups && {
        ...parts.wastedLookups,
        pairs: parts.wastedLookups.pairs.map((each) => ({
          ...each,
          cost: each.cost && { ...each.cost },
        })),
      },
      parts.digestedAt,
      parts.version,
    );
  }

  get key(): string {
    return runDigestKeyOf(this.runId, this.attempt);
  }

  supersedes(stored: StoredRunDigest): boolean {
    if (stored.shape !== this.shape) {
      return stored.shape < this.shape;
    }

    return stored.state !== 'digested' && stored.state !== this.state;
  }

  replacing(stored: { readonly version: number }): RunDigest {
    return new RunDigest(
      this.runId,
      this.attempt,
      this.workspaceId,
      this.teamId,
      this.taskId,
      this.recordedAt,
      this.state,
      this.shape,
      this.failures,
      this.droppedKinds,
      this.loops,
      this.droppedLoopKinds,
      this.setup,
      this.earlyReads,
      this.wastedLookups,
      this.digestedAt,
      stored.version,
    );
  }
}
