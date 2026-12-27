import { CorrectionCausedOutside } from '@maintenance/domain/events/correction-caused-outside.event';
import { CorrectionFaultChanged } from '@maintenance/domain/events/correction-fault-changed.event';
import { CorrectionFoundNoFault } from '@maintenance/domain/events/correction-found-no-fault.event';
import { CorrectionRestored } from '@maintenance/domain/events/correction-restored.event';
import { CorrectionRetracted } from '@maintenance/domain/events/correction-retracted.event';
import { InvalidCorrectionError } from '@maintenance/domain/exceptions/invalid-correction.error';
import {
  explainsAll,
  type OutsideCause,
} from '@maintenance/domain/services/outside-cause';
import {
  type CorrectionClassification,
  NOT_A_PATTERN,
} from '@maintenance/domain/value-objects/correction-classification.vo';
import type { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import {
  CorrectionPair,
  commitOf,
} from '@maintenance/domain/value-objects/correction-pair.vo';
import type { CorrectionPlace } from '@maintenance/domain/value-objects/correction-place.vo';
import {
  type CorrectionRevert,
  revertOf,
  type TimedRevert,
} from '@maintenance/domain/value-objects/correction-revert';
import {
  type CorrectionSource,
  WORDS_ALONE,
} from '@maintenance/domain/value-objects/correction-source';
import type { CorrectionUncheckable } from '@maintenance/domain/value-objects/correction-uncheckable';
import {
  madeNoEarlierThan,
  type NamedFixPullRequest,
} from '@maintenance/domain/value-objects/fix-pull-request';
import { startOf } from '@shared-kernel/domain/cut';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const MAX_TEXT = 4_000;

const KEY_MAX = 300;

const TEXTUAL: readonly CorrectionSource[] = [
  'message',
  'sent-back',
  'held',
  'review-comment',
  'agent-review',
];

interface CorrectionFields {
  readonly id: CorrectionId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly lineId: LineId;
  readonly stationId: StationId;
  readonly taskId: TaskId;
  readonly runId: RunId;
  readonly source: CorrectionSource;
  readonly key: string;
  readonly text: string | null;
  // The pull request of the task that a revert undid; null for one recorded before Spotlight kept it.
  readonly reverted: PullRequestUrl | null;
  readonly place: CorrectionPlace | null;
  readonly pair: CorrectionPair | null;
  // The agent's commit that a review comment was on, until the agent's next push pairs it with the fix.
  readonly reviewedHead: string | null;
  readonly notePosition: number | null;
  readonly author: UserId | null;
  readonly at: Date;
  readonly classification: CorrectionClassification | null;
  // Why it is no mistake of its run, as when the base moved after the run pushed; null when it is.
  readonly outside: OutsideCause | null;
  // Who took it back as no fault of the agent's, and when, kept after an undo.
  readonly retraction: CorrectionRetraction | null;
  // Who undid the last retraction, and when.
  readonly restoration: CorrectionRestoration | null;
  readonly version: number;
}

// A retraction, by a team member, or by nobody in Spotlight when a person dismissed the review on GitHub.
export interface CorrectionRetraction {
  readonly by: UserId | null;
  readonly at: Date;
}

export interface CorrectionRestoration {
  readonly by: UserId;
  readonly at: Date;
}

type Noted = Omit<
  CorrectionFields,
  | 'classification'
  | 'version'
  | 'outside'
  | 'retraction'
  | 'restoration'
  | 'reverted'
> & {
  readonly outside?: OutsideCause | null;
  readonly reverted?: PullRequestUrl | null;
};

const textOf = (raw: string | null): string | null => {
  if (raw === null) {
    return null;
  }

  const text = raw.trim();

  return text.length > MAX_TEXT ? `${startOf(text, MAX_TEXT)} …` : text;
};

const checked = (fields: CorrectionFields): CorrectionFields => {
  if (!fields.key.trim() || fields.key.length > KEY_MAX) {
    throw new InvalidCorrectionError(
      `is keyed within its task in at most ${KEY_MAX} characters`,
    );
  }

  if (TEXTUAL.includes(fields.source) && !nonEmpty(fields.text)) {
    throw new InvalidCorrectionError(`from a ${fields.source} says something`);
  }

  if (fields.source === 'push' && !fields.pair) {
    throw new InvalidCorrectionError(
      'from a push pairs the agent commit with the corrected one',
    );
  }

  if (
    fields.source !== 'push' &&
    fields.source !== 'review-comment' &&
    fields.pair
  ) {
    throw new InvalidCorrectionError(
      'pairs commits only when it is a push or a review comment',
    );
  }

  if (fields.reviewedHead !== null) {
    if (fields.source !== 'review-comment' || fields.pair) {
      throw new InvalidCorrectionError(
        'waits for the agent’s next push only when it is a review comment without a commit pair',
      );
    }

    commitOf(fields.reviewedHead, 'reviewed commit');
  }

  if ((fields.source === 'revert') !== (fields.reverted !== null)) {
    throw new InvalidCorrectionError(
      'names the pull request it undid when it is a revert, and only then',
    );
  }

  if (
    fields.notePosition !== null &&
    (!Number.isInteger(fields.notePosition) || fields.notePosition < 0)
  ) {
    throw new InvalidCorrectionError('cites a note by its position');
  }

  return fields;
};

// The corrections a conflict from the base's later work may explain.
const SENT_BACK_PUSHES: ReadonlySet<CorrectionSource> = new Set([
  'agent-review',
  'review-comment',
  'sent-back',
  'held',
]);

export class Correction extends EventRecorder {
  private constructor(private readonly s: CorrectionFields) {
    super();
  }

  static noted(input: Noted): Correction {
    const outside = input.outside ?? null;

    return Correction.faultFrom(
      null,
      new Correction(
        checked({
          ...input,
          reviewedHead:
            input.reviewedHead === null
              ? null
              : commitOf(input.reviewedHead, 'reviewed commit'),
          text: textOf(input.text),
          reverted: input.reverted ?? null,
          outside,
          retraction: null,
          restoration: null,
          // One the cause explains whole is no pattern of the station, so it is never grouped.
          classification:
            outside !== null && explainsAll(outside) ? NOT_A_PATTERN : null,
          version: 0,
        }),
      ),
    );
  }

  // Records which runs the change from one to the other faults or stops faulting, so Insights judges their station success again.
  private static faultFrom(
    before: Correction | null,
    after: Correction,
  ): Correction {
    const was = before?.faultsItsRun === true ? before.s : null;
    const is = after.faultsItsRun ? after.s : null;
    const sameRun = was !== null && is !== null && was.runId.equals(is.runId);

    if (before !== null) {
      after.inheritEvents(before);
    }

    for (const each of sameRun ? [] : [was, is]) {
      if (each !== null) {
        after.record(
          new CorrectionFaultChanged(
            each.id,
            each.workspaceId,
            each.lineId,
            each.stationId,
            each.runId,
          ),
        );
      }
    }

    return after;
  }

  static rehydrate(fields: CorrectionFields): Correction {
    if (fields.version < 0) {
      throw new InconsistentStateError('correction', 'has a negative version');
    }
    if (fields.outside === 'retracted' && fields.retraction === null) {
      throw new InconsistentStateError(
        'correction',
        'is retracted by nobody known',
      );
    }

    return new Correction(fields);
  }

  get id(): CorrectionId {
    return this.s.id;
  }

  get workspaceId(): WorkspaceId {
    return this.s.workspaceId;
  }

  get teamId(): TeamId {
    return this.s.teamId;
  }

  get lineId(): LineId {
    return this.s.lineId;
  }

  get stationId(): StationId {
    return this.s.stationId;
  }

  get taskId(): TaskId {
    return this.s.taskId;
  }

  get runId(): RunId {
    return this.s.runId;
  }

  get source(): CorrectionSource {
    return this.s.source;
  }

  get key(): string {
    return this.s.key;
  }

  get text(): string | null {
    return this.s.text;
  }

  get reverted(): PullRequestUrl | null {
    return this.s.reverted;
  }

  get place(): CorrectionPlace | null {
    return this.s.place;
  }

  get pair(): CorrectionPair | null {
    return this.s.pair;
  }

  get reviewedHead(): string | null {
    return this.s.reviewedHead;
  }

  get outside(): OutsideCause | null {
    return this.s.outside;
  }

  // Why a history check cannot check it, or null when it has a commit pair.
  get uncheckable(): CorrectionUncheckable | null {
    if (this.s.pair) {
      return null;
    }

    switch (this.s.source) {
      case 'message':
      case 'sent-back':
      case 'held':
      case 'agent-review':
        return 'message';
      case 'revert':
        return 'revert';
      case 'review-comment':
        return this.s.reviewedHead === null
          ? 'unknown-reviewed-commit'
          : 'awaiting-agent-push';
      case 'push':
        return null;
    }
  }

  // The revert this correction records, or null when it records something else.
  get revert(): CorrectionRevert | null {
    return this.s.source === 'revert' ? revertOf(this.s) : null;
  }

  get notePosition(): number | null {
    return this.s.notePosition;
  }

  get author(): UserId | null {
    return this.s.author;
  }

  get at(): Date {
    return this.s.at;
  }

  get classification(): CorrectionClassification | null {
    return this.s.classification;
  }

  get version(): number {
    return this.s.version;
  }

  get classified(): boolean {
    return this.s.classification !== null;
  }

  // Whether the run it corrects needed someone to step in. A person's
  // send-back, hold, push over the agent's work or revert does by the act.
  // Words alone, a message, a review comment or an agent's review, do only
  // once classification found they correct a mistake: until then they may be
  // a thanks, a question or a retry, and counting them would let a finding
  // appear and vanish between passes. Classification follows within minutes,
  // so a real correction counts on the next pass.
  // One caused outside the station counts as words alone do: only for the
  // mistakes its classification still found beside that cause.
  get faultsItsRun(): boolean {
    if (!WORDS_ALONE.includes(this.s.source) && this.s.outside === null) {
      return true;
    }

    const verdict = this.s.classification?.verdict;

    return verdict !== undefined && verdict !== NOT_A_PATTERN.verdict;
  }

  // Whether it may yet fault its run once classified: words alone, or a correction caused outside the station, that grouping has not classified. Until then it says nothing either way of the run's work.
  get awaitsClassification(): boolean {
    return this.s.classification === null && !this.faultsItsRun;
  }

  get correctsByReply(): boolean {
    return this.s.source === 'message' && this.faultsItsRun;
  }

  as(source: 'sent-back' | 'held'): Correction {
    if (this.s.source === source) {
      return this;
    }

    if (this.s.source !== 'message') {
      throw new InvalidCorrectionError(
        `from a ${this.s.source} cannot become one from a ${source}`,
      );
    }

    return Correction.faultFrom(this, new Correction({ ...this.s, source }));
  }

  // The agent pushed after the review comment: the commit the comment was on and the pushed head pair into the mistake and its fix.
  answered(repository: Repository, head: string): Correction {
    const reviewed = this.s.reviewedHead;

    if (
      reviewed === null ||
      !(this.s.place?.repository.equals(repository) ?? false) ||
      commitOf(head, 'pushed commit') === reviewed
    ) {
      return this;
    }

    return new Correction({
      ...this.s,
      reviewedHead: null,
      pair: CorrectionPair.of({ repository, before: reviewed, after: head }),
    });
  }

  // The run whose work it is about, found after it was recorded.
  attributedTo(run: {
    readonly runId: RunId;
    readonly stationId: StationId;
  }): Correction {
    return this.s.runId.equals(run.runId)
      ? this
      : Correction.faultFrom(
          this,
          new Correction({
            ...this.s,
            runId: run.runId,
            stationId: run.stationId,
          }),
        );
  }

  // An agent's review classified before grouping told the reviewer's own words from what Spotlight found under its note, or from how it asked the agent to check the work again (R11-P3-59): its text becomes the reviewer's own words, and one classified as a mistake is grouped again on them.
  groupedAgainInReviewersWords(words: string): Correction {
    const text = textOf(words);
    const regrouped = this.s.classification?.verdict === 'pattern';

    if (
      this.s.source !== 'agent-review' ||
      !nonEmpty(text) ||
      (text === this.s.text && !regrouped)
    ) {
      return this;
    }

    return Correction.faultFrom(
      this,
      new Correction({
        ...this.s,
        text,
        classification: regrouped ? null : this.s.classification,
      }),
    );
  }

  // A cause outside the station found after it was recorded: it is classified again with the cause known. A retraction is made only by retractedBy, which records who and when.
  causedOutside(outside: OutsideCause): Correction {
    if (this.s.outside !== null || outside === 'retracted') {
      return this;
    }

    return new Correction({
      ...this.s,
      outside,
      classification: explainsAll(outside) ? NOT_A_PATTERN : null,
    }).recorded(CorrectionCausedOutside);
  }

  // Whether its team sees it among the task's corrections: it counts against its run, the team retracted it and may undo that, or it is a review grouping has yet to read, which the team may retract meanwhile.
  get shownToTeam(): boolean {
    return (
      this.faultsItsRun ||
      this.retracted ||
      (this.awaitsClassification &&
        this.s.source !== 'message' &&
        this.s.outside === null)
    );
  }

  // Whether the team took it back as no fault of the agent's, as by dismissing the review it came of.
  get retracted(): boolean {
    return this.s.outside === 'retracted';
  }

  // Whether commit order is read for its cause once recorded.
  get causeReadAfterRecording(): boolean {
    return SENT_BACK_PUSHES.has(this.s.source);
  }

  get retraction(): CorrectionRetraction | null {
    return this.s.retraction;
  }

  get restoration(): CorrectionRestoration | null {
    return this.s.restoration;
  }

  // The team takes it back as no fault of the agent's, which outweighs any cause found before. A dismissal on GitHub (by null) leaves one a team member restored counting, so a dismissal delivered again never overrides that undo.
  retractedBy(by: UserId | null, at: Date): Correction {
    if (this.retracted || (by === null && this.s.restoration !== null)) {
      return this;
    }

    return new Correction({
      ...this.s,
      outside: 'retracted',
      classification: NOT_A_PATTERN,
      retraction: { by, at },
    }).recorded(CorrectionRetracted);
  }

  // A team member undid its retraction: it counts against its run again, and is grouped afresh. One never retracted stays as it is. A cause found before the retraction is read again, as when it was recorded.
  restoredBy(by: UserId, at: Date): Correction {
    return this.retracted
      ? new Correction({
          ...this.s,
          outside: null,
          classification: null,
          restoration: { by, at },
        }).recorded(CorrectionRestored)
      : this;
  }

  private recorded(
    event:
      | typeof CorrectionRetracted
      | typeof CorrectionRestored
      | typeof CorrectionCausedOutside,
  ): Correction {
    this.record(
      new event(
        this.s.id,
        this.s.workspaceId,
        this.s.lineId,
        this.s.stationId,
        this.s.runId,
      ),
    );

    return this;
  }

  classifiedAs(classification: CorrectionClassification): Correction {
    if (this.s.classification) {
      throw new InvalidCorrectionError('is classified only once');
    }

    const classified = Correction.faultFrom(
      this,
      new Correction({ ...this.s, classification }),
    );

    // One that awaited classification held its run off calibration's sides; found no mistake, it faults nothing, so no fault changed, yet the run is now known either way.
    if (this.awaitsClassification && !classified.faultsItsRun) {
      classified.record(
        new CorrectionFoundNoFault(
          this.s.id,
          this.s.workspaceId,
          this.s.lineId,
          this.s.stationId,
          this.s.runId,
        ),
      );
    }

    return classified;
  }
}

// The last revert that the corrections of a task record and that the team did not take back, or null when none does. pullRequests: those of the task, with when each merged. madeAt: when each reverting pull request merged, by its link, when that is known. One made at no known time counts from the merge it undid, the earliest it can have been, as the time of an old revert may be forgotten. Among those that nothing sets apart, the one recorded last.
export const lastRevertOf = (
  corrections: readonly Correction[],
  madeAt: ReadonlyMap<string, Date>,
  pullRequests: readonly NamedFixPullRequest[],
): TimedRevert | null => {
  const timeOf = (revert: TimedRevert): number =>
    madeNoEarlierThan(revert, pullRequests)?.getTime() ?? 0;

  return [...corrections]
    .sort((a, b) => a.at.getTime() - b.at.getTime())
    .flatMap(({ revert, retracted }) =>
      revert && !retracted
        ? [{ ...revert, madeAt: madeAt.get(revert.by.value) ?? null }]
        : [],
    )
    .reduce<TimedRevert | null>(
      (last, each) =>
        last !== null && timeOf(last) > timeOf(each) ? last : each,
      null,
    );
};
