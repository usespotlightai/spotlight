import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { Attachment } from '@work/domain/value-objects/attachment.vo';
import type { SpotlightQuestion } from '@work/domain/value-objects/spotlight-question';
import type { TaskFailure } from '@work/domain/value-objects/task-failure.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';

interface HandoverNote {
  readonly body: TaskNoteBody;
  readonly account: TaskNoteBody | null;
  readonly attachments: readonly Attachment[];
  // What Spotlight found under the note, which the body ends with; absent when it found nothing.
  readonly notice?: string;
  // A person stopped the run, so only people let the task go on. Absent when nobody did.
  readonly stopped?: boolean;
}

export type ResolvedHandover =
  | (HandoverNote & {
      readonly kind: 'review';
      readonly failure: TaskFailure | null;
      readonly suggestsClosing: boolean;
      readonly asked: boolean;
      // Why Spotlight asks, where neither the run nor a failure does.
      readonly raisedFor?: SpotlightQuestion;
    })
  | (HandoverNote & { readonly kind: 'done' })
  | (HandoverNote & { readonly kind: 'pass'; readonly stationId: StationId });

export const ResolvedHandover = {
  /** Adds what Spotlight found under the note, which the next station and people read alike. */
  withNotice: (
    handover: ResolvedHandover,
    notice: string | null,
  ): ResolvedHandover => {
    if (notice === null) {
      return handover;
    }

    const body = TaskNoteBody.of(`${handover.body.value}\n\n${notice}`);

    return handover.kind === 'pass'
      ? { ...handover, body, account: body, notice }
      : { ...handover, body, notice };
  },

  stoppedByAPerson: (handover: ResolvedHandover): ResolvedHandover => ({
    ...handover,
    stopped: true,
  }),

  raisedFor: (handover: ResolvedHandover): SpotlightQuestion | null =>
    handover.kind === 'review' ? (handover.raisedFor ?? null) : null,

  suggestsClosing: (handover: ResolvedHandover): boolean =>
    handover.kind === 'review' && handover.suggestsClosing,

  review: (
    body: TaskNoteBody,
    account: TaskNoteBody | null = null,
    attachments: readonly Attachment[] = [],
    suggestsClosing = false,
    raisedFor: SpotlightQuestion | null = null,
  ): ResolvedHandover => ({
    kind: 'review',
    body,
    account,
    attachments,
    failure: null,
    suggestsClosing,
    asked: false,
    ...(raisedFor === null ? {} : { raisedFor }),
  }),

  asked: (
    body: TaskNoteBody,
    account: TaskNoteBody | null,
    attachments: readonly Attachment[],
    suggestsClosing: boolean,
  ): ResolvedHandover => ({
    kind: 'review',
    body,
    account,
    attachments,
    failure: null,
    suggestsClosing,
    asked: true,
  }),

  failed: (
    body: TaskNoteBody,
    failure: TaskFailure,
    account: TaskNoteBody = body,
  ): ResolvedHandover => ({
    kind: 'review',
    body,
    account,
    attachments: [],
    failure,
    suggestsClosing: false,
    asked: false,
  }),

  done: (
    body: TaskNoteBody,
    account: TaskNoteBody | null = null,
    attachments: readonly Attachment[] = [],
  ): ResolvedHandover => ({
    kind: 'done',
    body,
    account,
    attachments,
  }),

  pass: (
    stationId: StationId,
    body: TaskNoteBody,
    attachments: readonly Attachment[] = [],
  ): ResolvedHandover => ({
    kind: 'pass',
    stationId,
    body,
    account: body,
    attachments,
  }),
};
