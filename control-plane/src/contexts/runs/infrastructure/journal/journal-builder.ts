import type {
  CheckoutDiff,
  EgressEnforcement,
  JournalStep,
  RunMarks,
  StepChange,
  StepLocation,
  TrailCall,
  TrailOutput,
  TrailSetupStep,
  TrailSpend,
  TrailTiming,
} from '@runs/application/contracts/run-journal.contract';
import type { CalledStep } from '@runs/domain/services/tool-attribution';
import {
  type AgentActivity,
  agentActivityOf,
} from '@runs/domain/value-objects/agent-activity.vo';
import { AgentTurns } from '@runs/domain/value-objects/agent-turns.vo';
import {
  AGENT_REMINDED,
  AGENT_STOPPED,
  BACKGROUND_LOST,
  BACKGROUND_SETTLED,
  BACKGROUND_WAITING,
  EGRESS_CHECKED,
  HARNESS_CONNECTED,
  HOOK_BRIEFED,
  HOOK_CALLED,
  HOOK_UNBRIEFED,
  isControlPlaneType,
  PROVISION_FAILED,
  RUN_PAUSED,
  STEP_ENDED,
  STEP_STARTED,
  TOOL_METERED,
  TOOL_REFUSED,
  WORKING_COPY_DIFF,
} from '@runs/domain/value-objects/journal-entry-type';
import { Money } from '@runs/domain/value-objects/money.vo';
import type { SpentReading } from '@runs/domain/value-objects/run-usage.vo';
import { SessionTotals } from '@runs/domain/value-objects/session-totals.vo';
import type { StepKind } from '@runs/domain/value-objects/step-kind';
import { Tokens } from '@runs/domain/value-objects/tokens.vo';
import {
  backgroundWorkIn,
  type WaitEnded,
} from '@runs/infrastructure/journal/background-work';
import {
  headAndTail,
  type OutputCut,
  TRAIL_CUT,
  trailOutputOf,
} from '@runs/infrastructure/journal/call-output';
import { isContextOverflow } from '@runs/infrastructure/journal/context-overflow';
import {
  controlPlaneFactsOf,
  journalEntryText,
} from '@runs/infrastructure/journal/control-plane-facts';
import { enforcementOf } from '@runs/infrastructure/journal/egress-enforcement';
import {
  type AgentMessage,
  type BackgroundItem,
  type ChildChanged,
  type ChildMessage,
  type ContextChanged,
  type FileChange,
  type HarnessEvent,
  harnessConnectedOf,
  harnessEventOf,
  type PlanEntry,
  type ToolChanged,
  type ToolLocation,
  type SessionStateName,
  type ToolOutput,
  type TurnEnded,
  type TurnStarted,
  type TurnUsage,
} from '@runs/infrastructure/journal/harness-events';
import {
  callEndingOf,
  harnessToolOf,
  readingPaths,
  requestedSkillOf,
} from '@runs/infrastructure/journal/harness-tools';
import {
  decoded,
  type Journalled,
} from '@runs/infrastructure/journal/journalled';
import { workingCopyDiffOf } from '@runs/infrastructure/journal/working-copy-diff';
import { startOf } from '@shared-kernel/domain/cut';
import { itemAt } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { ModelUsage } from '@shared-kernel/domain/value-objects/model-usage.vo';

const countOf = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;

const isCountWhenGiven = (value: unknown): boolean =>
  value === undefined || countOf(value) !== null;

const readableTurnUsage = (usage: TurnUsage | undefined): boolean =>
  usage === undefined ||
  [usage.input, usage.output, usage.cacheRead, usage.cacheWrite].every(
    isCountWhenGiven,
  );

const readableCost = (cost: ContextChanged['cost']): boolean =>
  cost === undefined ||
  (typeof cost.amount === 'number' &&
    Number.isFinite(cost.amount) &&
    cost.amount >= 0 &&
    typeof cost.currency === 'string' &&
    (cost.currency === '' || Money.isCurrency(cost.currency)));

const withoutUnreadableUsage = (event: HarnessEvent): HarnessEvent | null => {
  if (event.type === 'turn.ended' && !readableTurnUsage(event.data.usage)) {
    return { ...event, data: { ...event.data, usage: undefined } };
  }
  if (event.type === 'context.changed' && !readableCost(event.data.cost)) {
    return { ...event, data: { ...event.data, cost: undefined } };
  }

  return null;
};

const overflowsContext = (ended: TurnEnded): boolean =>
  ended.stop === 'failed' &&
  typeof ended.error === 'string' &&
  isContextOverflow(ended.error);

const USAGE_EVENTS: ReadonlySet<string> = new Set([
  'turn.ended',
  'context.changed',
]);

const DETAIL_LIMIT = 4_000;

const cutOrNone = (text: string | null | undefined): string | null =>
  text === null || text === undefined ? null : startOf(text, DETAIL_LIMIT);

const DETAIL_CUT: OutputCut = { limit: DETAIL_LIMIT, head: 1_000, tail: 2_900 };

const trailInput = (text: string | null): string | null =>
  text === null ? null : startOf(text, TRAIL_CUT.limit);

export interface JournalTrailCall extends Omit<TrailCall, 'journalStep'> {
  readonly position: number;
}

interface JournalTrail {
  readonly steps: number;
  readonly calls: readonly JournalTrailCall[];
  readonly spending: readonly TrailSpend[];
  readonly timing: TrailTiming | null;
}

const inTimeOrder = <T extends { readonly at: Date }>(
  readings: readonly T[],
): T[] => [...readings].sort((a, b) => a.at.getTime() - b.at.getTime());

// A guessed cost is the price of another model, so the run has no price rather than a wrong one.
const moneyOf = (cost: ContextChanged['cost']): Money | null =>
  cost !== undefined && cost.currency !== '' && Money.isCurrency(cost.currency)
    ? Money.maybe(cost.amount, cost.currency)
    : null;

const unfenced = (text: string): string => {
  const lines = text.split('\n');
  const opens = lines[0]?.trimEnd().startsWith('```');
  const closes = lines[lines.length - 1]?.trim() === '```';

  if (!opens) {
    return text;
  }

  return lines
    .slice(1, closes ? -1 : undefined)
    .join('\n')
    .trim();
};

const changed = (
  files: readonly FileChange[] | undefined,
): StepChange | null => {
  const file = files?.[0];

  return file
    ? {
        path: file.path,
        before: startOf(file.before ?? '', DETAIL_LIMIT),
        after: startOf(file.after ?? '', DETAIL_LIMIT),
      }
    : null;
};

const changedOnce = (call: ToolChanged): StepChange | null =>
  call.status === 'completed' ? changed(call.files) : null;

const locationsOf = (
  locations: readonly ToolLocation[] | undefined,
): StepLocation[] =>
  (locations ?? []).flatMap((each) =>
    each.path ? [{ path: each.path, line: each.line ?? null }] : [],
  );

const textOf = (raw: unknown): string | null => {
  if (raw === undefined || raw === null) {
    return null;
  }
  if (typeof raw === 'string') {
    return raw || null;
  }

  try {
    return JSON.stringify(raw, null, 2);
  } catch {
    return null;
  }
};

const written = (raw: unknown): string | null => cutOrNone(textOf(raw));

const trailOutputIn = (raw: unknown): TrailOutput | null => {
  const text = textOf(raw);

  return text === null ? null : trailOutputOf(text);
};

interface HookCalled {
  readonly target?: unknown;
  readonly request?: unknown;
  readonly response?: unknown;
  readonly failed?: unknown;
  readonly startedAt?: unknown;
  readonly ms?: unknown;
  readonly note?: unknown;
}

interface RunnerStep {
  readonly id?: unknown;
  readonly failed?: unknown;
  readonly output?: unknown;
}

const objectIn = (event: Journalled): object | null => {
  try {
    const read: unknown = JSON.parse(decoded(event.data ?? ''));
    return typeof read === 'object' ? read : null;
  } catch {
    return null;
  }
};

const runnerStepOf = (event: Journalled): RunnerStep => objectIn(event) ?? {};

const startedAt = (called: HookCalled, fallback: Date): Date => {
  const at =
    typeof called.startedAt === 'string' && called.startedAt !== ''
      ? new Date(called.startedAt)
      : fallback;

  return Number.isNaN(at.getTime()) ? fallback : at;
};

const inPlace = <Step extends { readonly startedAt: Date }>(
  steps: readonly Step[],
  step: Step,
): Step[] => {
  const at = steps.findIndex((each) => each.startedAt > step.startedAt);

  return at === -1
    ? [...steps, step]
    : [...steps.slice(0, at), step, ...steps.slice(at)];
};

const trimmedName = (call: ToolChanged): string | undefined => {
  const trimmed = call.name?.trim();
  return trimmed === '' ? undefined : trimmed;
};

const subagentTitleOf = (changed: ChildChanged): string | undefined => {
  if (nonEmpty(changed.title)) {
    return changed.title;
  }
  return nonEmpty(changed.description) ? changed.description : undefined;
};

const planned = (entries: readonly PlanEntry[]): string =>
  entries
    .map((each) => {
      const status = nonEmpty(each.status) ? `[${each.status}] ` : '';
      return `${status}${each.content}`.trim();
    })
    .filter(Boolean)
    .join('\n');

interface Building {
  id: string | null;
  kind: StepKind;
  text: string;
  status: string | null;
  tool: string | null;
  named: string | null;
  detail: string | null;
  trailDetail: TrailOutput | null;
  locations: StepLocation[];
  input: string | null;
  output: string | null;
  trailOutput: TrailOutput | null;
  change: StepChange | null;
  startedAt: Date;
  workingAt: Date | null;
  endedAt: Date;
}

const bare = (kind: StepKind, text: string, at: Date): Building => ({
  id: null,
  kind,
  text,
  status: null,
  tool: null,
  named: null,
  detail: null,
  trailDetail: null,
  locations: [],
  input: null,
  output: null,
  trailOutput: null,
  change: null,
  startedAt: at,
  workingAt: null,
  endedAt: at,
});

const WORKING = 'in_progress';

const RUNNING = 'running';

const ENDED_STATUSES = new Set(['completed', 'failed']);

interface RefusedCall {
  readonly toolCallId?: unknown;
}

const WAIT_ENDS: Readonly<
  Record<
    WaitEnded,
    { status: string; detail: (still: string) => string | null }
  >
> = {
  settled: { status: 'completed', detail: () => null },
  'handed-over': { status: 'completed', detail: () => null },
  limit: {
    status: 'completed',
    detail: (still) => `Still running at the wait limit: ${still}`,
  },
  message: { status: 'completed', detail: () => 'A person sent a message.' },
  stopped: { status: 'completed', detail: () => 'The run stopped waiting.' },
  gone: { status: 'failed', detail: () => 'The agent stopped.' },
};

const tasksIn = (data: string | null): readonly string[] =>
  backgroundWorkIn(data).tasks;

const subagentStatusOf = (changed: ChildChanged): string | null => {
  if (!changed.state) {
    return null;
  }
  if (changed.state !== 'idle') {
    return 'running';
  }
  return changed.stop === 'failed' || changed.stop === 'cancelled'
    ? 'failed'
    : 'completed';
};

const NOTIFIED = new Set<HarnessEvent['type']>([
  'message',
  'tool.changed',
  'tool.output',
  'plan.changed',
  'context.changed',
  'child.changed',
  'child.message',
]);

const transcriptOf = (steps: readonly JournalStep[]): string | null =>
  startOf(
    steps
      .flatMap((step) => {
        if (step.kind === 'tool') {
          return [`- ${step.text}`];
        }
        return step.kind === 'message' && step.text ? [step.text] : [];
      })
      .join('\n'),
    DETAIL_LIMIT,
  ) || null;

export class JournalBuilder {
  #steps: Building[] = [];
  readonly #hooks: JournalStep[] = [];
  readonly #runnerSteps: Building[] = [];
  readonly #running = new Map<string, Building>();
  readonly #tools = new Map<string, number>();
  readonly #printed = new Map<string, string>();
  readonly #refused = new Set<string>();
  #textStep: Building | null = null;
  #textId: string | null = null;
  #spent: SpentReading | null = null;
  #egressEnforcement: EgressEnforcement | null = null;
  #workingCopyDiff: readonly CheckoutDiff[] | null = null;
  readonly #spentBySession = new Map<string, SpentReading>();
  readonly #spending: TrailSpend[] = [];
  readonly #sessionTotals = new Map<string, Money | null>();
  #tokens = Tokens.UNREPORTED;
  #metered = ModelUsage.none();
  #usageUnreadable = false;
  #contextOverflowed = false;
  #first: Date | null = null;
  #last: Date | null = null;
  readonly #notifiedAt: Date[] = [];
  readonly #pausedAt: Date[] = [];
  #opened: Date | null = null;
  #ready: Date | null = null;
  #runnerFirst: Date | null = null;
  #agentStopped: Date | null = null;
  #closed: Date | null = null;
  #reading = false;
  #root = '';
  readonly #subagents = new Map<
    string,
    { at: number; journal: JournalBuilder }
  >();
  #waiting: Building | null = null;
  #status: SessionStateName | null = null;
  #background: readonly BackgroundItem[] = [];

  constructor(
    began: Date | null = null,
    private readonly before: SessionTotals = SessionTotals.NONE,
  ) {
    this.#opened = began;
  }

  take(event: Journalled): void {
    if (event.type === HOOK_CALLED) {
      this.hookCalled(event);
      return;
    }

    if (event.type === HOOK_BRIEFED || event.type === HOOK_UNBRIEFED) {
      this.hookBriefed(event);
      return;
    }

    if (event.type === TOOL_METERED) {
      this.meteredBy(event);
      return;
    }

    this.#opened = this.#opened ?? event.at;
    this.#closed = event.at;

    if (!isControlPlaneType(event.type)) {
      this.runnerStamped(event.at);
    }

    switch (event.type) {
      case 'working-copy.ready':
        this.#ready = event.at;
        break;
      case WORKING_COPY_DIFF:
        this.#workingCopyDiff = workingCopyDiffOf(event.data);
        break;
      case STEP_STARTED:
        this.stepStarted(event);
        break;
      case STEP_ENDED:
        this.stepEnded(event);
        break;
      case 'turn.started':
      case 'turn.ended':
      case 'session.state':
      case 'message':
      case 'tool.changed':
      case 'tool.output':
      case 'plan.changed':
      case 'background.changed':
      case 'child.changed':
      case 'child.message':
      case 'context.changed':
        this.harnessEvent(event);
        break;
      case PROVISION_FAILED:
        this.failedToProvision(event);
        break;
      case RUN_PAUSED:
        this.#pausedAt.push(event.at);
        break;
      case TOOL_REFUSED:
        this.refused(event);
        break;
      case EGRESS_CHECKED:
        this.checked(event);
        break;
      case AGENT_STOPPED:
        this.#agentStopped = event.at;
        break;
      case HARNESS_CONNECTED:
        this.connected(event);
        break;
      case AGENT_REMINDED:
        this.reminded(event);
        break;
      case BACKGROUND_WAITING:
        this.waited(event);
        break;
      case BACKGROUND_SETTLED:
        this.settled(event);
        break;
      case BACKGROUND_LOST:
        this.lost(event);
        break;
      default:
        break;
    }
  }

  private runnerStamped(at: Date): void {
    if (!this.#runnerFirst || at < this.#runnerFirst) {
      this.#runnerFirst = at;
    }
  }

  private connected(event: Journalled): void {
    const connected = harnessConnectedOf(event);
    this.#reading = connected !== null;
    this.#root = connected?.session ?? '';
  }

  private harnessEvent(event: Journalled): void {
    if (!this.#reading) {
      return;
    }

    const read = harnessEventOf(event);

    if (!read) {
      this.#usageUnreadable ||= USAGE_EVENTS.has(event.type);
      return;
    }

    const stripped = withoutUnreadableUsage(read);

    this.#usageUnreadable ||= stripped !== null;
    this.happened(stripped ?? read, event.at);
  }

  private happened(event: HarnessEvent, at: Date): void {
    if (NOTIFIED.has(event.type)) {
      this.#first = this.#first ?? at;
      this.#last = at;
      this.#notifiedAt.push(at);
    }

    if (event.type === 'child.message') {
      this.messaged(event.data);
    }

    const session = event.data.session;
    const subagent = nonEmpty(session)
      ? this.subagentOwning(session)
      : undefined;
    if (subagent) {
      subagent.journal.happened(event, at);
      const step = itemAt(this.#steps, subagent.at);
      if (step) {
        step.endedAt = at;
      }
      return;
    }

    switch (event.type) {
      case 'child.changed':
        this.subagent(event.data, at);
        break;
      case 'message':
        this.said(event.data, at);
        break;
      case 'tool.changed':
        this.tool(event.data, at);
        break;
      case 'tool.output':
        this.toolOutput(event.data);
        break;
      case 'plan.changed':
        this.means(event.data.entries, at);
        break;
      case 'context.changed':
        this.cost(event.data, nonEmpty(session) ? session : this.#root, at);
        break;
      case 'turn.ended':
        this.used(event.data.usage);
        this.#contextOverflowed ||= overflowsContext(event.data);
        break;
      case 'turn.started':
        this.turned(event.data, at);
        break;
      case 'session.state':
        this.#status = event.data.state;
        break;
      case 'background.changed':
        this.#background = event.data.items;
        break;
      case 'child.message':
        break;
    }
  }

  private turned(started: TurnStarted, at: Date): void {
    if (started.origin !== 'self') {
      return;
    }

    this.flushText();
    this.#steps.push(bare('turn', started.cause ?? '', at));
  }

  private used(usage: TurnUsage | undefined): void {
    if (!usage) {
      return;
    }

    this.#tokens = this.#tokens.plus(
      Tokens.of({
        input: countOf(usage.input),
        output: countOf(usage.output),
        cacheRead: countOf(usage.cacheRead),
        cacheWrite: countOf(usage.cacheWrite),
      }),
    );
  }

  private refused(event: Journalled): void {
    const refused: RefusedCall | null = objectIn(event);

    if (
      refused !== null &&
      typeof refused.toolCallId === 'string' &&
      refused.toolCallId !== ''
    ) {
      this.#refused.add(refused.toolCallId);
    }
  }

  private checked(event: Journalled): void {
    this.#egressEnforcement =
      enforcementOf(event.data) ?? this.#egressEnforcement;
  }

  private stepStarted(event: Journalled): void {
    const step = this.runnerStep(event);
    step.status = RUNNING;

    const { id } = runnerStepOf(event);
    if (typeof id === 'string' && id) {
      this.#running.set(id, step);
    }
  }

  private stepEnded(event: Journalled): void {
    const { id, failed, output } = runnerStepOf(event);
    const started = typeof id === 'string' ? this.#running.get(id) : undefined;
    const step = started ?? this.runnerStep(event);
    if (typeof id === 'string') {
      this.#running.delete(id);
    }

    step.status = failed === true ? 'failed' : 'completed';
    step.endedAt = event.at;
    step.detail =
      typeof output === 'string' && output
        ? headAndTail(output, DETAIL_CUT)
        : null;
  }

  private runnerStep(event: Journalled): Building {
    this.flushText();

    const step = bare('hook', event.message ?? 'a hook', event.at);
    this.#steps.push(step);
    this.#runnerSteps.push(step);
    return step;
  }

  private hookCalled(event: Journalled): void {
    if (!this.#closed || event.at > this.#closed) {
      this.#closed = event.at;
    }

    const called: HookCalled | null = objectIn(event);
    if (called === null) {
      return;
    }

    this.#hooks.push({
      kind: 'hook',
      text: journalEntryText(event) ?? '',
      status: called.failed === true ? 'failed' : 'ok',
      tool: typeof called.target === 'string' ? called.target : null,
      detail: typeof called.note === 'string' ? called.note : null,
      ms: typeof called.ms === 'number' ? called.ms : 0,
      startedAt: startedAt(called, event.at),
      locations: [],
      input: written(called.request),
      output: written(called.response),
      change: null,
    });
  }

  private hookBriefed(event: Journalled): void {
    const facts = controlPlaneFactsOf(event);

    if (facts.type !== HOOK_BRIEFED && facts.type !== HOOK_UNBRIEFED) {
      return;
    }

    this.#hooks.push({
      kind: 'hook',
      text: journalEntryText(event) ?? '',
      status: 'ok',
      tool: null,
      detail:
        facts.type === HOOK_BRIEFED ? startOf(facts.text, DETAIL_LIMIT) : null,
      ms: 0,
      startedAt: event.at,
      locations: [],
      input: null,
      output: null,
      change: null,
    });
  }

  private meteredBy(event: Journalled): void {
    const facts = controlPlaneFactsOf(event);

    if (facts.type === TOOL_METERED) {
      this.#metered = this.#metered.with(facts.call);
    } else {
      this.#usageUnreadable = true;
    }
  }

  private failedToProvision(event: Journalled): void {
    this.flushText();

    const facts = controlPlaneFactsOf(event);
    const step = bare(
      'hook',
      journalEntryText(event) ?? 'Provisioning failed',
      event.at,
    );
    step.status = 'failed';
    step.detail =
      facts.type === 'provision.failed'
        ? startOf(facts.detail, DETAIL_LIMIT)
        : null;

    this.#steps.push(step);
  }

  steps(): JournalStep[] {
    this.flushText();

    return this.#hooks.reduce<JournalStep[]>(
      inPlace,
      this.#steps.map(
        ({
          startedAt,
          endedAt,
          id,
          named: _named,
          workingAt: _workingAt,
          trailDetail: _trailDetail,
          trailOutput: _trailOutput,
          ...step
        }) => ({
          ...step,
          detail:
            step.kind === 'subagent' && id !== null
              ? transcriptOf(this.#subagents.get(id)?.journal.steps() ?? [])
              : step.detail,
          ms: endedAt.getTime() - startedAt.getTime(),
          startedAt,
        }),
      ),
    );
  }

  calls(): CalledStep[] {
    this.flushText();

    const turns = this.turns();

    return [
      ...this.#steps.flatMap((step) =>
        step.kind === 'tool' ? [this.calledOf(step, turns)] : [],
      ),
      ...[...this.#subagents.values()].flatMap(({ journal }) =>
        journal.calls(),
      ),
    ];
  }

  private calledOf(step: Building, turns: AgentTurns | null): CalledStep {
    const tool = harnessToolOf(step.named, step.text, step.tool);
    const ending = callEndingOf(
      step.status,
      step.id !== null && this.#refused.has(step.id),
    );

    return {
      server: tool.server,
      tool: tool.tool,
      requestedSkill: requestedSkillOf(tool, step.input),
      paths: readingPaths(tool, step.tool, [
        ...step.locations.map((each) => each.path),
        step.input,
      ]),
      ms:
        ending === 'unfinished'
          ? null
          : (turns?.workingWithin({
              from: (step.workingAt ?? step.startedAt).getTime(),
              to: step.endedAt.getTime(),
            }) ?? 0),
      ending,
    };
  }

  trail(): JournalTrail {
    this.flushText();

    const positions: number[] = [];
    let steps = 0;

    for (const step of this.#steps) {
      positions.push(steps);
      steps += step.kind === 'message' ? 0 : 1;
    }

    const placed = this.#hooks.reduce<
      { readonly startedAt: Date; readonly index: number | null }[]
    >(
      (each, hook) => inPlace(each, { startedAt: hook.startedAt, index: null }),
      this.#steps.map((step, index) => ({ startedAt: step.startedAt, index })),
    );
    const journalPositions = new Map(
      placed.flatMap((each, position) =>
        each.index === null ? [] : [[each.index, position] as const],
      ),
    );
    const journalPositionOf = (index: number): number =>
      journalPositions.get(index) ?? index;

    const own = this.#steps.flatMap((step, index) =>
      step.kind === 'tool'
        ? [
            this.trailCallOf(
              step,
              itemAt(positions, index) ?? 0,
              journalPositionOf(index),
            ),
          ]
        : [],
    );
    const delegated = [...this.#subagents.entries()].flatMap(
      ([subagentId, { at, journal }]) =>
        journal.trail().calls.map((call) => ({
          ...call,
          subagentId: call.subagentId ?? subagentId,
          step: itemAt(positions, at) ?? 0,
          position: journalPositionOf(at),
        })),
    );

    return {
      steps,
      calls: [...own, ...delegated].sort(
        (a, b) => a.startedAt.getTime() - b.startedAt.getTime(),
      ),
      spending: this.spending(),
      timing: this.timing(),
    };
  }

  private timing(): TrailTiming | null {
    const startedAt = this.#runnerFirst;

    if (!startedAt) {
      return null;
    }

    const ready = this.#ready;
    const lastUpdate = this.#last;
    const stopped = this.#agentStopped;

    return {
      startedAt,
      readyAt: ready,
      agentEndedAt:
        this.#first && lastUpdate
          ? stopped && stopped > lastUpdate
            ? stopped
            : lastUpdate
          : null,
      setupSteps: ready
        ? this.#runnerSteps.flatMap((step): TrailSetupStep[] =>
            step.status !== RUNNING &&
            step.endedAt <= ready &&
            step.endedAt > step.startedAt
              ? [
                  {
                    name: step.text,
                    ms: step.endedAt.getTime() - step.startedAt.getTime(),
                  },
                ]
              : [],
          )
        : [],
    };
  }

  private spending(): TrailSpend[] {
    return inTimeOrder([
      ...this.#spending,
      ...[...this.#subagents.entries()].flatMap(([subagentId, { journal }]) =>
        journal.spending().map((spend) => ({
          ...spend,
          subagentId: spend.subagentId ?? subagentId,
        })),
      ),
    ]);
  }

  private trailCallOf(
    step: Building,
    position: number,
    journalPosition: number,
  ): JournalTrailCall {
    const tool = harnessToolOf(step.named, step.text, step.tool);

    return {
      step: position,
      position: journalPosition,
      subagentId: null,
      server: tool.server,
      tool: tool.tool,
      kind: step.tool,
      title: step.text,
      paths: step.locations.map((each) => each.path),
      input: trailInput(step.input),
      inputCut: step.input !== null && step.input.length > TRAIL_CUT.limit,
      output: step.trailDetail ?? step.trailOutput,
      ending: callEndingOf(
        step.status,
        step.id !== null && this.#refused.has(step.id),
      ),
      startedAt: step.startedAt,
    };
  }

  ms(): number | null {
    return this.turns()?.ms ?? null;
  }

  private turns(): AgentTurns | null {
    return AgentTurns.of(this.#notifiedAt, this.#pausedAt);
  }

  marks(): RunMarks {
    return {
      startedAt: this.#opened,
      readyAt: this.#ready,
      firstAgentUpdateAt: this.#first,
      lastAgentUpdateAt: this.#last,
      agentStoppedAt: this.#agentStopped,
      endedAt: this.#closed,
    };
  }

  spent(): SpentReading | null {
    return this.#spent;
  }

  egressEnforcement(): EgressEnforcement | null {
    return this.#egressEnforcement;
  }

  workingCopyDiff(): readonly CheckoutDiff[] | null {
    return this.#workingCopyDiff;
  }

  activity(): AgentActivity | null {
    return agentActivityOf({
      stopped: this.#agentStopped !== null,
      waitingForBackground: this.#waiting !== null,
      session: this.#status,
    });
  }

  background(): readonly BackgroundItem[] {
    return this.#background;
  }

  spentBySession(): ReadonlyMap<string, SpentReading> {
    return new Map([
      ...this.#spentBySession,
      ...[...this.#subagents.values()].flatMap(({ journal }) => [
        ...journal.spentBySession(),
      ]),
    ]);
  }

  /** The running total of each session as the harness last reported it, also a guessed one; null where it then named no cost. */
  sessionTotals(): ReadonlyMap<string, Money | null> {
    return new Map([
      ...this.#sessionTotals,
      ...[...this.#subagents.values()].flatMap(({ journal }) => [
        ...journal.sessionTotals(),
      ]),
    ]);
  }

  tokens(): Tokens {
    return this.#tokens;
  }

  metered(): ModelUsage {
    return this.#metered;
  }

  usageUnreadable(): boolean {
    return this.#usageUnreadable;
  }

  contextOverflowed(): boolean {
    return this.#contextOverflowed;
  }

  private cost(changed: ContextChanged, session: string, at: Date): void {
    const total = moneyOf(changed.cost);
    const cost =
      total && changed.cost?.guessed !== true
        ? this.before.spentSince(session, total)
        : null;

    this.#sessionTotals.set(session, total);

    this.#spent = { used: changed.used, size: changed.size, cost };
    this.#spentBySession.set(session, this.#spent);
    this.#spending.push({
      at,
      session,
      subagentId: null,
      cost: cost && { amount: cost.amount, currency: cost.currency },
    });
  }

  private means(entries: readonly PlanEntry[], at: Date): void {
    if (entries.length === 0) {
      return;
    }

    this.flushText();

    const step = bare(
      'planned',
      `Planned ${entries.length} ${entries.length === 1 ? 'step' : 'steps'}`,
      at,
    );
    step.detail = planned(entries);

    this.#steps.push(step);
  }

  private said(message: AgentMessage, at: Date): void {
    if (!message.text || message.role === 'user') {
      return;
    }

    const kind = message.role === 'thought' ? 'thought' : 'message';

    if (this.#textStep?.kind === kind && this.#textId === message.id) {
      this.#textStep.text = message.replace
        ? message.text
        : this.#textStep.text + message.text;
      this.#textStep.endedAt = at;
      return;
    }

    this.flushText();
    this.#textStep = bare(kind, message.text, at);
    this.#textId = message.id;
  }

  private tool(call: ToolChanged, at: Date): void {
    const found = this.#tools.get(call.id);
    const step = found === undefined ? undefined : itemAt(this.#steps, found);

    if (found === undefined || !step) {
      this.flushText();

      const started = bare('tool', call.title, at);
      started.id = call.id;
      started.status = call.status ?? null;
      started.tool = call.kind ?? null;
      started.named = trimmedName(call) ?? null;
      started.workingAt = call.status === WORKING ? at : null;
      started.locations = locationsOf(call.locations);
      started.input = written(call.input);
      started.output = written(call.output);
      started.trailOutput = trailOutputIn(call.output);
      started.change = changedOnce(call);

      this.#steps.push(started);
      this.#tools.set(call.id, this.#steps.length - 1);
      return;
    }

    const locations = locationsOf(call.locations);

    this.#steps[found] = {
      ...step,
      text: call.title,
      status: call.status ?? step.status,
      tool: call.kind ?? step.tool,
      named: trimmedName(call) ?? step.named,
      locations: locations.length > 0 ? locations : step.locations,
      input: written(call.input) ?? step.input,
      output: written(call.output) ?? step.output,
      trailOutput: trailOutputIn(call.output) ?? step.trailOutput,
      change: changedOnce(call) ?? step.change,
      workingAt: step.workingAt ?? (call.status === WORKING ? at : null),
      endedAt:
        step.status !== null && ENDED_STATUSES.has(step.status)
          ? step.endedAt
          : at,
    };
  }

  private toolOutput(output: ToolOutput): void {
    const found = this.#tools.get(output.id);
    const step = found === undefined ? undefined : itemAt(this.#steps, found);
    if (!step || !output.text) {
      return;
    }

    const printed = output.replace
      ? output.text
      : `${this.#printed.get(output.id) ?? ''}${output.text}`;
    this.#printed.set(output.id, printed);
    step.detail = headAndTail(unfenced(printed), DETAIL_CUT);
    step.trailDetail = trailOutputIn(unfenced(printed));
  }

  private owns(sessionId: string): boolean {
    return this.subagentOwning(sessionId) !== undefined;
  }

  private subagentOwning(
    sessionId: string,
  ): { at: number; journal: JournalBuilder } | undefined {
    return (
      this.#subagents.get(sessionId) ??
      [...this.#subagents.values()].find(({ journal }) =>
        journal.owns(sessionId),
      )
    );
  }

  private subagent(changed: ChildChanged, at: Date): void {
    const id = changed.child;

    this.flushText();

    const known = this.#subagents.get(id);
    const step = known ? itemAt(this.#steps, known.at) : undefined;
    if (step) {
      step.text = subagentTitleOf(changed) ?? step.text;
      step.status = subagentStatusOf(changed) ?? step.status;
      step.endedAt = at;
      return;
    }

    const started = bare(
      'subagent',
      subagentTitleOf(changed) ?? 'a subagent',
      at,
    );
    started.id = id;
    started.status = subagentStatusOf(changed) ?? 'running';
    this.#steps.push(started);
    this.#subagents.set(id, {
      at: this.#steps.length - 1,
      journal: new JournalBuilder(at, this.before),
    });
  }

  private messaged(message: ChildMessage): void {
    const text = message.text.trim();
    if (!text) {
      return;
    }

    const to = nonEmpty(message.to)
      ? this.#subagents.get(message.to)
      : undefined;
    const from = nonEmpty(message.from)
      ? this.#subagents.get(message.from)
      : undefined;
    const toStep = to ? itemAt(this.#steps, to.at) : undefined;
    const fromStep = from ? itemAt(this.#steps, from.at) : undefined;

    if (toStep && toStep.input === null) {
      toStep.input = startOf(text, DETAIL_LIMIT);
    }
    if (fromStep && !to) {
      fromStep.output = startOf(text, DETAIL_LIMIT);
    }
  }

  private reminded(event: Journalled): void {
    this.flushText();

    const step = bare('reminded', 'the agent to hand over', event.at);
    step.detail = event.message;
    this.#steps.push(step);
  }

  private waited(event: Journalled): void {
    const tasks = tasksIn(event.data);
    if (tasks.length === 0) {
      return;
    }

    this.flushText();

    const step = bare('waited', tasks.join('; '), event.at);
    step.status = 'running';
    this.#steps.push(step);
    this.#waiting = step;
  }

  private settled(event: Journalled): void {
    const step = this.#waiting;
    if (!step) {
      return;
    }

    const { ended } = backgroundWorkIn(event.data);
    const ending = ended ? WAIT_ENDS[ended] : null;
    step.status = ending?.status ?? 'completed';
    step.endedAt = event.at;
    step.detail = ending?.detail(tasksIn(event.data).join('; ')) ?? null;
    this.#waiting = null;
  }

  private lost(event: Journalled): void {
    const tasks = tasksIn(event.data);
    if (tasks.length === 0) {
      return;
    }

    this.flushText();

    const step = bare('lost', `${tasks.join('; ')} with the sandbox`, event.at);
    step.status = 'failed';
    this.#steps.push(step);
  }

  private flushText(): void {
    if (this.#textStep) {
      this.#steps.push({ ...this.#textStep, text: this.#textStep.text.trim() });
      this.#textStep = null;
      this.#textId = null;
    }
  }
}
