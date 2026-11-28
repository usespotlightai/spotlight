import { itemAt } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { Attachment } from '@work/domain/value-objects/attachment.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';

export interface BriefedNote {
  readonly station: string | null;
  readonly body: string;
  readonly attachments: readonly Attachment[];
}

export interface BriefedReviewComment {
  readonly at: NotePosition;
  readonly place: string | null;
  readonly body: string;
}

export interface DecisionOnRecord {
  readonly kind: string;
  readonly title: string;
  readonly why: string;
  readonly paths: readonly string[];
  readonly disputes: readonly string[];
}

interface BriefedAttachmentParts {
  readonly id: string;
  readonly name: string;
  readonly contentType: string;
  readonly size: number;
}

export interface BriefedTaskParts {
  readonly stationId: string;
  readonly title: string;
  readonly description: string | null;
  readonly reviewing: string | null;
  readonly attachments: readonly BriefedAttachmentParts[];
  readonly notes: readonly {
    readonly station: string | null;
    readonly body: string;
    readonly attachments: readonly BriefedAttachmentParts[];
  }[];
  readonly openReviewComments: readonly {
    readonly at: number;
    readonly place: string | null;
    readonly body: string;
  }[];
  readonly decisions: readonly DecisionOnRecord[];
  readonly reviewsAgain?: boolean;
}

const attachmentParts = (
  attachments: readonly Attachment[],
): BriefedAttachmentParts[] =>
  attachments.map((each) => ({
    id: each.id.value,
    name: each.name,
    contentType: each.contentType,
    size: each.size,
  }));

const decisionsCopied = (
  decisions: readonly DecisionOnRecord[],
): DecisionOnRecord[] =>
  decisions.map((each) => ({
    kind: each.kind,
    title: each.title,
    why: each.why,
    paths: [...each.paths],
    disputes: [...each.disputes],
  }));

const sameDecisions = (
  one: readonly DecisionOnRecord[],
  other: readonly DecisionOnRecord[],
): boolean =>
  JSON.stringify(decisionsCopied(one)) ===
  JSON.stringify(decisionsCopied(other));

const sameAttachments = (
  one: readonly Attachment[],
  other: readonly Attachment[],
): boolean =>
  one.length === other.length &&
  one.every((each, at) => other[at]?.equals(each));

export class BriefedTask {
  private constructor(
    readonly stationId: StationId,
    readonly title: string,
    readonly description: string | null,
    readonly reviewing: Repository | null,
    readonly attachments: readonly Attachment[],
    readonly notes: readonly BriefedNote[],
    readonly openReviewComments: readonly BriefedReviewComment[],
    readonly decisions: readonly DecisionOnRecord[],
    readonly reviewsAgain: boolean,
  ) {}

  static of(input: {
    stationId: StationId;
    title: string;
    description: string | null;
    reviewing: Repository | null;
    attachments: readonly Attachment[];
    notes: readonly BriefedNote[];
    openReviewComments: readonly BriefedReviewComment[];
    decisions?: readonly DecisionOnRecord[];
    reviewsAgain?: boolean;
  }): BriefedTask {
    return new BriefedTask(
      input.stationId,
      input.title,
      input.description,
      input.reviewing,
      [...input.attachments],
      input.notes.map((each) => ({
        station: each.station,
        body: each.body,
        attachments: [...each.attachments],
      })),
      input.openReviewComments.map((each) => ({
        at: each.at,
        place: each.place,
        body: each.body,
      })),
      decisionsCopied(input.decisions ?? []),
      input.reviewsAgain ?? false,
    );
  }

  withDecisions(decisions: readonly DecisionOnRecord[]): BriefedTask {
    // oxlint-disable-next-line typescript/no-misused-spread -- a value object copies its own fields
    return BriefedTask.of({ ...this, decisions });
  }

  static rehydrate(parts: BriefedTaskParts): BriefedTask {
    return BriefedTask.of({
      stationId: StationId.of(parts.stationId),
      title: parts.title,
      description: parts.description,
      reviewing: nonEmpty(parts.reviewing)
        ? Repository.of(parts.reviewing)
        : null,
      attachments: parts.attachments.map(Attachment.rehydrate),
      notes: parts.notes.map((each) => ({
        station: each.station,
        body: each.body,
        attachments: each.attachments.map(Attachment.rehydrate),
      })),
      openReviewComments: parts.openReviewComments.map((each) => ({
        at: NotePosition.of(each.at),
        place: each.place,
        body: each.body,
      })),
      decisions: parts.decisions,
      reviewsAgain: parts.reviewsAgain ?? false,
    });
  }

  get allAttachments(): readonly Attachment[] {
    return [
      ...this.attachments,
      ...this.notes.flatMap((note) => note.attachments),
    ];
  }

  get parts(): BriefedTaskParts {
    return {
      stationId: this.stationId.value,
      title: this.title,
      description: this.description,
      reviewing: this.reviewing?.value ?? null,
      attachments: attachmentParts(this.attachments),
      notes: this.notes.map((each) => ({
        station: each.station,
        body: each.body,
        attachments: attachmentParts(each.attachments),
      })),
      openReviewComments: this.openReviewComments.map((each) => ({
        at: each.at.value,
        place: each.place,
        body: each.body,
      })),
      decisions: decisionsCopied(this.decisions),
      reviewsAgain: this.reviewsAgain,
    };
  }

  equals(other: BriefedTask): boolean {
    return (
      this.stationId.equals(other.stationId) &&
      this.title === other.title &&
      this.description === other.description &&
      (this.reviewing?.value ?? null) === (other.reviewing?.value ?? null) &&
      sameAttachments(this.attachments, other.attachments) &&
      this.notes.length === other.notes.length &&
      this.notes.every((each, at) => {
        const theirs = itemAt(other.notes, at);
        return (
          theirs !== undefined &&
          each.station === theirs.station &&
          each.body === theirs.body &&
          sameAttachments(each.attachments, theirs.attachments)
        );
      }) &&
      this.openReviewComments.length === other.openReviewComments.length &&
      this.openReviewComments.every((each, at) => {
        const theirs = itemAt(other.openReviewComments, at);
        return (
          theirs !== undefined &&
          each.at.equals(theirs.at) &&
          each.place === theirs.place &&
          each.body === theirs.body
        );
      }) &&
      sameDecisions(this.decisions, other.decisions) &&
      this.reviewsAgain === other.reviewsAgain
    );
  }
}
