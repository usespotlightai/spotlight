import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { RunFailureCode } from '@shared-kernel/domain/value-objects/run-failure-code';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type {
  TaskNote,
  TaskNoteKind,
} from '@work/domain/entities/task-note.entity';
import { repositoriesReviewedOrAll } from '@work/domain/services/task-checkouts';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import type { UntrialableReason } from '@work/domain/value-objects/untrialable-reason';

export type TrialArchive = 'none' | 'stored' | 'gone';

// A run its runner never got ready, or whose credential the model provider rejected, or that the operator stopped letting use secrets, did no work at its station, so it is none of the station's runs to replay (R11-P3-1, R11-P3-14).
export const BEFORE_ITS_WORK: readonly RunFailureCode[] = [
  'credential-rejected',
  'secrets-not-allowed',
  'unprepared',
  'unfetched',
  'unprovisioned',
  'start-gate-unanswered',
];

export interface TrialFacts {
  readonly inWorkspace: boolean;
  readonly taskId: TaskId | null;
  readonly stationId: StationId | null;
  readonly ended: boolean;
  readonly startedFrom: boolean;
  readonly archive: TrialArchive;
  readonly briefed: boolean;
  readonly taskExists: boolean;
  readonly wentOnAfterAsking: boolean;
}

type TrialAnswer = 'not-asked' | 'present' | 'gone';

export interface TrialInputs {
  readonly filesStored: boolean;
  readonly answer: TrialAnswer;
}

export interface TrialBlock {
  readonly reason: UntrialableReason;
  readonly description: string;
}

// A run whose ask was its last note handed its task to a person, as its replay can.
export const wentOnAfterAsking = (kinds: readonly TaskNoteKind[]): boolean => {
  const asked = kinds.indexOf('asked');

  return asked !== -1 && asked < kinds.length - 1;
};

export const wentOnAfterAskingIn = (
  notes: readonly TaskNote[],
  run: RunId,
): boolean =>
  wentOnAfterAsking(
    notes
      .filter((note) => note.voice.run?.equals(run) ?? false)
      .map((note) => note.kind),
  );

export type TrialReach = 'whole-run' | 'up-to-its-ask';

export const trialBlockOf = (
  facts: TrialFacts | null,
  reach: TrialReach = 'whole-run',
): TrialBlock | null => {
  if (!facts?.inWorkspace) {
    return {
      reason: 'unknown-run',
      description: 'The run is not in this workspace.',
    };
  }
  if (!facts.taskId || !facts.stationId) {
    return {
      reason: 'not-a-task-run',
      description: 'It did not work a task of its own.',
    };
  }
  if (!facts.ended) {
    return { reason: 'still-running', description: 'It has not ended yet.' };
  }
  if (!facts.startedFrom) {
    return {
      reason: 'no-starting-point',
      description: 'It never reported a starting point.',
    };
  }
  if (!facts.briefed) {
    return {
      reason: 'no-briefing',
      description: 'Its task briefing was not stored.',
    };
  }
  if (!facts.taskExists) {
    return { reason: 'task-gone', description: 'Its task was deleted.' };
  }
  if (facts.archive === 'gone') {
    return {
      reason: 'archive-gone',
      description:
        'The working copy archive that it started from is no longer stored.',
    };
  }
  // A replay cannot give the answer at the point the agent asked, and the
  // run's later attempts go on from the live agent's own session.
  if (facts.wentOnAfterAsking && reach === 'whole-run') {
    return {
      reason: 'asked-a-person',
      description:
        'It went on with a person’s answer, which a replay cannot give.',
    };
  }

  return null;
};

export const trialInputsBlockOf = (inputs: TrialInputs): TrialBlock | null => {
  if (!inputs.filesStored) {
    return {
      reason: 'attachments-gone',
      description: 'A file from its task briefing is no longer stored.',
    };
  }
  if (inputs.answer === 'gone') {
    return {
      reason: 'answer-gone',
      description:
        'The change people accepted or what they said is no longer there.',
    };
  }

  return null;
};

interface TrialCheckoutFact {
  readonly checkedOutAt: string;
  readonly repository: Repository | null;
}

/** What a run checked out, held against the repositories a run of its task checks out on a line. */
export interface TrialRepositories {
  readonly checkouts: readonly TrialCheckoutFact[];
  readonly reviewing: Repository | null;
  readonly line: LineMap;
}

export const trialRepositoriesBlockOf = ({
  checkouts,
  reviewing,
  line,
}: TrialRepositories): TrialBlock | null => {
  const repositories = repositoriesReviewedOrAll(reviewing, line);
  const isOf = (checkout: TrialCheckoutFact, repository: Repository) =>
    checkout.repository?.equals(repository) ?? false;
  const gone = checkouts.find(
    (each) => !repositories.some((repository) => isOf(each, repository)),
  );

  if (gone) {
    return {
      reason: 'repository-gone',
      description: `The line no longer has repository ${gone.checkedOutAt}.`,
    };
  }

  const missing = repositories.find(
    (repository) => !checkouts.some((each) => isOf(each, repository)),
  );

  if (missing) {
    return {
      reason: 'repository-missing',
      description: `It ran without repository ${missing.value}, which the line has now.`,
    };
  }

  return null;
};

/**
 * Whether a run can be picked for trials on its station's line as it is now.
 * `onLine` is null where the run's line is not known; a trial plan checks the
 * candidate's repositories again when a trial is ordered.
 */
const trialBlockOnLineOf = (
  facts: TrialFacts | null,
  onLine: TrialRepositories | null,
  reach: TrialReach,
): TrialBlock | null =>
  trialBlockOf(facts, reach) ??
  (onLine ? trialRepositoriesBlockOf(onLine) : null);

export interface TrialNote {
  readonly position: number;
  readonly kind: TaskNoteKind;
  readonly ofTheRun: boolean;
  readonly byAPerson: boolean;
}

export const replyToFirstAskOf = (
  notes: readonly TrialNote[],
): number | null => {
  const ordered = [...notes].sort(
    (one, other) => one.position - other.position,
  );
  const ask = ordered.find((each) => each.ofTheRun && each.kind === 'asked');
  const after = ordered.filter(
    (each) => ask !== undefined && each.position > ask.position,
  );
  const reply = after.find((each) => each.byAPerson);
  const runWentOn = after.find((each) => each.ofTheRun);

  return reply && (!runWentOn || reply.position < runWentOn.position)
    ? reply.position
    : null;
};

export const trialNotesOf = (
  notes: readonly TaskNote[],
  run: RunId,
): TrialNote[] =>
  notes.map((note) => ({
    position: note.position.value,
    kind: note.kind,
    ofTheRun: note.voice.run?.equals(run) ?? false,
    byAPerson: note.voice.isPerson,
  }));

// A run that went on after asking is trialable up to its first ask only when a person replied to that ask.
export const trialReachOf = (
  upToItsAsk: boolean,
  notes: readonly TrialNote[],
): TrialReach =>
  upToItsAsk && replyToFirstAskOf(notes) !== null
    ? 'up-to-its-ask'
    : 'whole-run';

/** A run that went on after a person's reply stands only for work people sent back, replayed up to its first ask. */
export interface TrialStanding {
  readonly block: TrialBlock | null;
  readonly sentBackOnly: boolean;
  readonly replyToFirstAsk: number | null;
}

export const trialStandingOnLineOf = (
  facts: TrialFacts | null,
  onLine: TrialRepositories | null,
  notes: readonly TrialNote[],
): TrialStanding => {
  const upToItsAsk = trialBlockOnLineOf(
    facts,
    onLine,
    trialReachOf(true, notes),
  );
  const block = upToItsAsk ?? trialBlockOf(facts);
  const sentBackOnly = upToItsAsk === null && block !== null;

  return {
    block,
    sentBackOnly,
    replyToFirstAsk: sentBackOnly ? replyToFirstAskOf(notes) : null,
  };
};
