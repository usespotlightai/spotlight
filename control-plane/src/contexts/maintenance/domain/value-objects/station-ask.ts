import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

// The station's next note after a person's answer: a hand-over of the work, with the move it made (none when the run handed it over as done), another ask, or something else.
export type AskFollowUp =
  | {
      readonly kind: 'passed';
      readonly move: {
        readonly byRun: boolean;
        // The position on the line of the station it moved the task to; null when that station is gone.
        readonly toPosition: number | null;
      } | null;
    }
  | { readonly kind: 'asked' | 'other' };

// A run's ask in words to a person, with the answer that came right after it and what the station did next.
export interface StationAsk {
  readonly runId: RunId;
  readonly taskId: TaskId;
  readonly position: number;
  readonly askedAt: Date;
  // Where the station sits on its line.
  readonly stationPosition: number;
  // The run suggested closing the task (`--suggest done`).
  readonly suggestsDone: boolean;
  readonly answer: { readonly position: number; readonly at: Date } | null;
  readonly next: {
    readonly runId: RunId | null;
    readonly followUp: AskFollowUp;
  } | null;
}

// What maintenance's classification of a person's answer found: whether it corrects the run, and its words. Unclassified answers are left out.
export interface AnswerReading {
  readonly taskId: TaskId;
  readonly position: number;
  readonly corrects: boolean;
  readonly text: string | null;
}

interface AsksReadCap {
  readonly most: number;
  readonly of: 'asks';
}

export type AsksRead =
  | { readonly kind: 'read'; readonly asks: readonly StationAsk[] }
  | { readonly kind: 'cut'; readonly cap: AsksReadCap };
