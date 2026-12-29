import { InvalidJudgeReasonError } from '@replays/domain/exceptions/invalid-judge-reason.error';
import { Citation } from '@replays/domain/value-objects/citation.vo';
import { JudgeReason } from '@replays/domain/value-objects/judge-reason.vo';
import type { ReferenceQuestion } from '@replays/domain/value-objects/reference-question';
import { startOf } from '@shared-kernel/domain/cut';
import { sameRepositoryName } from '@shared-kernel/domain/services/repository-names';

const MAX_PROMPT_STEPS = 80_000;

const MAX_PROMPT_HUNKS = 60_000;

const MAX_PROMPT_LINE_CHARS = 500;

const MAX_PROMPT_HUNK_LINES = 200;

const ITEM_OVERHEAD = 64;

const MAX_PROMPT_TITLE_CHARS = 300;

const MAX_PROMPT_DESCRIPTION_CHARS = 4_000;

const MAX_PROMPT_NOTE_CHARS = 12_000;

const MAX_PROMPT_ROUND_ASKS = 6;

const REFERENCE = 'reference:';

export interface JudgedStep {
  readonly index: number;
  readonly kind: string;
  readonly tool: string | null;
  readonly text: string;
  readonly input: string | null;
  readonly output: string | null;
}

export interface JudgedHunk {
  readonly id: string;
  readonly path: string;
  readonly header: string;
  readonly lines: readonly string[];
}

/** Round 2 and on of a task at a station: what was said on the task since the station last handed it over. */
export interface JudgedStationRound {
  readonly round: number;
  readonly asks: readonly string[];
}

/** Where the change a replay is compared with comes from. */
type ChangeSource = 'pull-request' | 'accepted-run';

/**
 * Where what a replay is compared with comes from: a change, or, where the accepted run changed no file, the note it
 * handed the task over with.
 */
export type ReferenceSource = ChangeSource | 'accepted-handover';

/**
 * Where a run handed its task: to a person, to the station named, or on to the end of its line. The name is null where
 * the line no longer names the station.
 */
export type HandedTo =
  | { readonly kind: 'person' }
  | { readonly kind: 'station'; readonly name: string | null }
  | { readonly kind: 'onward' };

/** The note a run handed its task over with, and where it handed it. */
export interface JudgedHandover {
  readonly note: string;
  readonly to: HandedTo;
}

export type AcceptedChange =
  | { readonly source: ChangeSource; readonly hunks: readonly JudgedHunk[] }
  | {
      readonly source: 'accepted-handover';
      readonly handover: JudgedHandover;
    };

interface ChangeReference {
  readonly source: ChangeSource;
  readonly hunks: readonly JudgedHunk[];
  readonly hunksLeftOut: number;
}

interface HandoverReference {
  readonly source: 'accepted-handover';
  readonly handover: JudgedHandover;
}

/** What the judge compares a replay with: the accepted change, or the note the accepted run handed the task over with. */
export type JudgedReference = ChangeReference | HandoverReference;

/** The question the judge asks of a replay compared with what people accepted. */
export const referenceQuestionOf = (
  reference: Pick<AcceptedChange, 'source'>,
): ReferenceQuestion =>
  reference.source === 'accepted-handover' ? 'handover' : 'change';

/** A hunk of a stack a reference pinned: the repository it changes, and whether a person pushed it. */
export interface PinnedHunk extends JudgedHunk {
  readonly repository: string | null;
  readonly pushed: boolean;
}

/** The stacks a reference pinned: whether it pinned any, and their hunks. */
export interface PinnedChange {
  readonly stacks: boolean;
  readonly hunks: readonly PinnedHunk[];
}

const judgedOf = ({ id, path, header, lines }: PinnedHunk): JudgedHunk => ({
  id,
  path,
  header,
  lines,
});

// A run's hunk paths start with the checkout's folder, which names the repository as a push's stack does, in any case.
const inRepository = (hunk: JudgedHunk, repository: string | null): boolean =>
  repository === null ||
  repository === '' ||
  repository === '.' ||
  (hunk.path.includes('/') &&
    sameRepositoryName(hunk.path.split('/')[0] ?? '', repository));

/** The run people accepted, as a reference reads it. */
export interface AcceptedRunEvidence {
  readonly hunks: readonly JudgedHunk[];
  readonly handover: JudgedHandover | null;
  /** Whether the run made a change of its own: a commit, or a file it edited in its checkouts; null where unknown. */
  readonly ownChange: boolean | null;
}

/**
 * What a replay is compared with. A run that made no change of its own, as a review that only reads the branch it was
 * handed, gives the note it handed the task over with: its branch holds the work of runs before it, not its own.
 * Otherwise a person's pushes are the pull request's change. In each repository no one pushed to, the accepted run's
 * own change is its journalled one, diffed from where the run last branched off its base branch, as a replay's is;
 * its stack only where the journal holds none. A run that changed no file and pinned no stack gives its handover too.
 */
export const acceptedChangeOf = (
  pinned: PinnedChange,
  run: AcceptedRunEvidence | null,
): AcceptedChange | null => {
  if (run?.handover && run.ownChange === false) {
    return { source: 'accepted-handover', handover: run.handover };
  }

  const pushed = pinned.hunks.filter((each) => each.pushed);
  const journalled = (run?.hunks ?? []).filter(
    (hunk) => !pushed.some((each) => inRepository(hunk, each.repository)),
  );
  const own =
    journalled.length > 0
      ? journalled
      : pinned.hunks.filter((each) => !each.pushed).map(judgedOf);

  if (pushed.length > 0) {
    return { source: 'pull-request', hunks: [...pushed.map(judgedOf), ...own] };
  }
  if (own.length > 0) {
    return { source: 'accepted-run', hunks: own };
  }

  return !pinned.stacks && run?.handover
    ? { source: 'accepted-handover', handover: run.handover }
    : null;
};

export interface CitedReason {
  readonly text: string;
  readonly steps: readonly number[];
  readonly hunks: readonly string[];
}

const clipped = (text: string, max: number): string =>
  text.length > max ? `${startOf(text, max)} …` : text;

const sizeOfStep = (step: JudgedStep): number =>
  ITEM_OVERHEAD +
  step.kind.length +
  (step.tool?.length ?? 0) +
  step.text.length +
  (step.input?.length ?? 0) +
  (step.output?.length ?? 0);

const sizeOfHunk = (hunk: JudgedHunk): number =>
  hunk.lines.reduce(
    (sum, line) => sum + line.length,
    ITEM_OVERHEAD + hunk.id.length + hunk.path.length + hunk.header.length,
  );

const clippedLines = (lines: readonly string[]): string[] => {
  const selected = lines
    .slice(0, MAX_PROMPT_HUNK_LINES)
    .map((line) => clipped(line, MAX_PROMPT_LINE_CHARS));
  const left = lines.length - selected.length;

  return left > 0 ? [...selected, `… ${left} more lines`] : selected;
};

const latestWithin = (steps: readonly JudgedStep[]): JudgedStep[] => {
  const selected: JudgedStep[] = [];
  let used = 0;

  for (const step of [...steps].reverse()) {
    if (used + sizeOfStep(step) > MAX_PROMPT_STEPS) {
      break;
    }

    selected.push(step);
    used += sizeOfStep(step);
  }

  return selected.reverse();
};

const firstWithin = (hunks: readonly JudgedHunk[]): JudgedHunk[] => {
  const selected: JudgedHunk[] = [];
  let used = 0;

  for (const hunk of hunks) {
    const shortened = { ...hunk, lines: clippedLines(hunk.lines) };

    if (used + sizeOfHunk(shortened) > MAX_PROMPT_HUNKS) {
      break;
    }

    selected.push(shortened);
    used += sizeOfHunk(shortened);
  }

  return selected;
};

export class JudgeEvidence {
  private constructor(
    readonly title: string,
    readonly description: string | null,
    readonly steps: readonly JudgedStep[],
    readonly stepsLeftOut: number,
    readonly hunks: readonly JudgedHunk[],
    readonly hunksLeftOut: number,
    readonly stationRound: JudgedStationRound | null,
  ) {}

  static of(input: {
    title: string;
    description: string | null;
    steps: readonly JudgedStep[];
    hunks: readonly JudgedHunk[];
    stationRound?: JudgedStationRound | null;
  }): JudgeEvidence {
    const steps = latestWithin(input.steps);
    const hunks = firstWithin(input.hunks);
    const round = input.stationRound ?? null;

    return new JudgeEvidence(
      clipped(input.title, MAX_PROMPT_TITLE_CHARS),
      input.description === null
        ? null
        : clipped(input.description, MAX_PROMPT_DESCRIPTION_CHARS),
      steps,
      input.steps.length - steps.length,
      hunks,
      input.hunks.length - hunks.length,
      round && {
        round: round.round,
        asks: round.asks
          .slice(-MAX_PROMPT_ROUND_ASKS)
          .map((each) => clipped(each, MAX_PROMPT_DESCRIPTION_CHARS)),
      },
    );
  }

  referenceOf(accepted: AcceptedChange): JudgedReference | null {
    if (accepted.source === 'accepted-handover') {
      return {
        source: accepted.source,
        handover: {
          note: clipped(accepted.handover.note, MAX_PROMPT_NOTE_CHARS),
          to: accepted.handover.to,
        },
      };
    }

    const selected = firstWithin(
      accepted.hunks.map((hunk) => ({
        ...hunk,
        id: `${REFERENCE}${hunk.id}`,
      })),
    );

    return selected.length > 0
      ? {
          source: accepted.source,
          hunks: selected,
          hunksLeftOut: accepted.hunks.length - selected.length,
        }
      : null;
  }

  get isEmpty(): boolean {
    return this.steps.length === 0 && this.hunks.length === 0;
  }

  reasonOf(cited: CitedReason): JudgeReason {
    const steps = cited.steps.map((index) => {
      const step = this.steps.find((each) => each.index === index);

      if (!step) {
        throw new InvalidJudgeReasonError('can cite only steps the judge read');
      }

      return Citation.ofStep(step.index);
    });
    const hunks = cited.hunks.map((id) => {
      const hunk = this.hunks.find((each) => each.id === id);

      if (!hunk) {
        throw new InvalidJudgeReasonError('can cite only hunks the judge read');
      }

      return Citation.ofHunk(hunk.id);
    });

    return JudgeReason.of({
      text: cited.text,
      citations: [...steps, ...hunks],
    });
  }

  groundedReasons(cited: readonly CitedReason[]): JudgeReason[] {
    return cited.flatMap((each) => {
      try {
        return [this.reasonOf(each)];
      } catch (error) {
        if (error instanceof InvalidJudgeReasonError) {
          return [];
        }
        throw error;
      }
    });
  }
}
