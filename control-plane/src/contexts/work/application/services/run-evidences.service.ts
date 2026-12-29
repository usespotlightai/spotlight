import type {
  JournalStep,
  RunJournal,
} from '@runs/application/contracts/run-journal.contract';
import type {
  RunFacts,
  RunFactsPort,
} from '@runs/application/ports/run-facts.port';
import type { RunJournalReadingsPort } from '@runs/application/ports/run-journal-readings.port';
import type { WorkingCopyHandoffsPort } from '@runs/application/ports/working-copy-handoffs.port';
import { startOf } from '@shared-kernel/domain/cut';
import { endOf } from '@shared-kernel/domain/end-of';
import { firstOf } from '@shared-kernel/domain/item-at';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { RunOrdersMapper } from '@work/application/mappers/run-orders.mapper';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type {
  EvidencedHandover,
  EvidencedStationRound,
  EvidencedRun,
  EvidencedStep,
  RunEvidencePort,
} from '@work/application/ports/run-evidence.port';
import type { RunJournalReaderPort } from '@work/application/ports/run-journal-reader.port';
import type { Dispatch } from '@work/domain/aggregates/dispatch.aggregate';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import type { DispatchRepository } from '@work/domain/repositories/dispatch.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { committedSinceStart } from '@work/domain/services/committed-since-start';
import type { RunHandover } from '@work/domain/services/handed-over-by';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';

const MAX_TEXT = 4_000;

// A planning station's note is its work, and its last line is judged, so notes and commands keep far more.
const MAX_NOTE = 12_000;

const MAX_ROUND_ASKS = 6;

interface TaskOfRun {
  readonly taskId: string;
  readonly title: string;
  readonly description: string | null;
  readonly handover: EvidencedHandover | null;
  readonly stationRound: EvidencedStationRound | null;
  readonly branch: string | null;
  readonly base: string | null;
}

const evidencedHandover = (
  handover: RunHandover | null,
): EvidencedHandover | null =>
  handover && {
    note: clipped(handover.note.value, MAX_NOTE),
    to:
      handover.to.kind === 'station'
        ? { kind: 'station', name: handover.to.name?.value ?? null }
        : handover.to,
  };

const stationRoundOf = (
  task: Task | null,
  dispatch: Dispatch,
  stationId: StationId,
  line: LineMap | null,
): EvidencedStationRound | null => {
  const round = task?.roundAt(stationId, dispatch.orderedAt, line);

  return round
    ? {
        round: round.round,
        asks: round.asks
          .slice(-MAX_ROUND_ASKS)
          .map((each) => clipped(each.value, MAX_TEXT)),
      }
    : null;
};

const branchesOf = (task: Task | null) => ({
  branch: task?.branch.value ?? null,
  base: task?.base?.value ?? null,
});

const MAX_TOOL_IO_CHARS = 2_000;

const OUTPUT_HEAD_CHARS = 500;

const COMMAND_HEAD_CHARS = 4_000;

const clipped = (text: string, max: number): string =>
  text.length > max ? `${startOf(text, max)} …` : text;

const clippedOrNone = (text: string | null): string | null =>
  text === null ? null : clipped(text, MAX_TOOL_IO_CHARS);

const keepingEnds = (text: string, max: number, head: number): string =>
  text.length <= max
    ? text
    : `${startOf(text, head)}\n…\n${endOf(text, max - head)}`;

// Commands print their outcome last, so a long output keeps its end.
const keepingEnd = (text: string | null): string | null =>
  text === null
    ? null
    : keepingEnds(text, MAX_TOOL_IO_CHARS, OUTPUT_HEAD_CHARS);

const COMMAND_INPUT = /^\{\s*"command":\s*"((?:[^"\\]|\\.)*)/;

/** The start of the command a tool input names, as far as the journal kept it. */
const commandStartOf = (input: string): string | null => {
  const found = COMMAND_INPUT.exec(input);

  if (!found) {
    return null;
  }

  try {
    // The journal may have cut the input inside an escape.
    const kept = found[1].replace(/\\u[0-9a-fA-F]{0,3}$/, '');
    const command: unknown = JSON.parse(`"${kept}"`);

    return typeof command === 'string' && command.length > 0 ? command : null;
  } catch {
    return null;
  }
};

const COMMAND_TOOL = 'execute';

const parsedInput = (input: string): Record<string, unknown> | null => {
  try {
    const parsed: unknown = JSON.parse(input);

    return typeof parsed === 'object' && parsed !== null ? { ...parsed } : null;
  } catch {
    return null;
  }
};

// A command's text is the whole command; its input repeats it as JSON, cut shorter, and misleads a reader.
const inputOf = (step: JournalStep): string | null => {
  if (
    step.input === null ||
    step.kind !== 'tool' ||
    step.tool !== COMMAND_TOOL
  ) {
    return clippedOrNone(step.input);
  }

  const parsed = parsedInput(step.input);

  if (!parsed) {
    const start = commandStartOf(step.input);

    return start !== null && step.text.startsWith(start)
      ? null
      : clippedOrNone(step.input);
  }

  const { command, ...rest } = parsed;

  if (command !== step.text) {
    return clippedOrNone(step.input);
  }

  return Object.keys(rest).length > 0
    ? clippedOrNone(JSON.stringify(rest, null, 2))
    : null;
};

const textOf = (step: JournalStep): string =>
  step.kind === 'tool' && step.tool === COMMAND_TOOL
    ? keepingEnds(step.text, MAX_NOTE, COMMAND_HEAD_CHARS)
    : clipped(step.text, MAX_TEXT);

const evidenced = (step: JournalStep, index: number): EvidencedStep => ({
  index,
  kind: step.kind,
  tool: step.tool,
  text: textOf(step),
  input: inputOf(step),
  // What a command printed arrives as the tool step's detail, not its output.
  output: keepingEnd(
    step.output ?? (step.kind === 'tool' ? step.detail : null),
  ),
});

export class RunEvidences implements RunEvidencePort {
  constructor(
    private readonly runs: RunFactsPort,
    private readonly tasks: TaskRepository,
    private readonly journals: RunJournalReaderPort,
    private readonly dispatches: DispatchRepository,
    private readonly readings: RunJournalReadingsPort,
    private readonly lines: LineMapsPort,
    private readonly handoffs: WorkingCopyHandoffsPort,
  ) {}

  async of(runId: string): Promise<EvidencedRun | null> {
    const run = await this.found(RunId.of(runId));
    const dispatch = run ? await this.dispatches.find(run.runId) : null;
    const task =
      dispatch && run ? await this.taskOf(dispatch, run.runId) : null;
    const attempts = run ? await this.journals.attemptsOfRun(run.runId) : [];
    const numbered = run ? this.readings.stepsThrough(attempts, null) : null;

    if (!run || !dispatch || !task || !numbered) {
      return null;
    }

    return {
      runId: run.runId.value,
      ...task,
      steps: numbered.map(({ step, index }) => evidenced(step, index)),
      hunks: this.readings.hunksIn(attempts, run.checkouts),
      ownChange: await this.ownChangeIn(run, attempts),
      trial: dispatch.subject.kind === 'trial',
      blockedTools:
        dispatch.subject.kind === 'trial' && dispatch.order
          ? RunOrdersMapper.blockedToolsOf(dispatch.order)
          : [],
    };
  }

  /**
   * Whether the run made a change of its own, by the tree it left against the one it began on, as its runner told.
   * Where the runner did not tell, a commit or a file its tools left changed says it did; else the run that left it
   * the working copy says: a run that began where that one ended and left the same change made none of its own.
   */
  private async ownChangeIn(
    run: RunFacts,
    attempts: readonly RunJournal[],
  ): Promise<boolean | null> {
    const told = this.readings.changedSinceStartIn(attempts);

    if (told !== null) {
      return told;
    }

    const began = run.startedFrom?.checkouts ?? null;
    const committed = committedSinceStart(began, run.endHeads);

    if (this.editedIn(run, attempts) || committed === true) {
      return true;
    }
    if (committed === null || began === null) {
      return null;
    }

    const left = await this.handoffs.leftWorkingCopyOf(run.runId);
    const before = left ? firstOf(await this.runs.of([left])) : undefined;

    // Only a run that ended on the commits this one began on left it what it found.
    if (!before || committedSinceStart(began, before.endHeads) !== false) {
      return null;
    }

    const same = this.readings.sameChangeIn(
      attempts,
      await this.journals.attemptsOfRun(before.runId),
    );

    return same === null ? null : !same;
  }

  // A file the run's tools left changed in its checkouts, committed or not.
  private editedIn(run: RunFacts, attempts: readonly RunJournal[]): boolean {
    return (
      this.readings.workingCopyPathsIn({
        runId: run.runId.value,
        checkouts: run.checkouts,
        paths: attempts.flatMap((journal) =>
          this.readings.fileChangesOf(journal).map((each) => each.path),
        ),
      }).length > 0
    );
  }

  async ownChangeOf(runId: string): Promise<boolean | null> {
    const run = await this.found(RunId.of(runId));

    if (!run) {
      return null;
    }

    return this.ownChangeIn(run, await this.journals.attemptsOfRun(run.runId));
  }

  private async found(runId: RunId): Promise<RunFacts | null> {
    const run = firstOf(await this.runs.of([runId]));

    return run ?? null;
  }

  private async taskOf(
    dispatch: Dispatch,
    runId: RunId,
  ): Promise<TaskOfRun | null> {
    const { subject } = dispatch;

    if (subject.kind === 'trial') {
      const original = await this.dispatches.find(subject.basedOn);
      const briefed = original?.briefedTask;

      if (original?.subject.kind !== 'task' || !briefed) {
        return null;
      }

      const { taskId, stationId } = original.subject;
      const [task, line] = await Promise.all([
        this.tasks.find(taskId),
        this.lines.findByStation(stationId),
      ]);

      return {
        taskId: taskId.value,
        title: briefed.title,
        description: briefed.description,
        handover: null,
        stationRound: stationRoundOf(task, original, stationId, line),
        ...branchesOf(task),
      };
    }

    if (subject.kind !== 'task') {
      return null;
    }

    const [task, line] = await Promise.all([
      this.tasks.find(subject.taskId),
      this.lines.findByStation(subject.stationId),
    ]);

    if (!task) {
      return null;
    }

    return {
      taskId: task.id.value,
      title: task.title.value,
      description: task.description?.value ?? null,
      handover: evidencedHandover(task.handoverOf(runId, line)),
      stationRound: stationRoundOf(task, dispatch, subject.stationId, line),
      ...branchesOf(task),
    };
  }
}
