import { InvalidLessonError } from '@maintenance/domain/exceptions/invalid-lesson.error';
import { lessonTextOf } from '@maintenance/domain/services/lesson-text';
import {
  LESSON_SCOPES,
  type LessonComponent,
  type LessonConfidence,
  type LessonEvidence,
  type LessonKind,
  type LessonReading,
  type LessonScope,
  type LessonSource,
  type LessonVerdict,
  readingOf,
} from '@maintenance/domain/value-objects/lesson-evidence';
import type { LessonId } from '@maintenance/domain/value-objects/lesson-id.vo';
import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { LessonChange } from '@maintenance/domain/value-objects/search-outcome';
import { itemAt } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// Where a lesson was learned and where it applies: the whole workspace, a team, a line or one station. A wider lesson keeps the station it was learned at, when it had one.
export interface LessonPlace {
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly lineId: LineId;
  readonly stationId: StationId | null;
  readonly scope: LessonScope;
  readonly kind: LessonKind;
  readonly failureMode: string;
  readonly cue: string;
  // The pattern whose outcome taught it.
  readonly patternId: PatternId | null;
}

// One step wider, and why: lessons of other places that taught the same independently.
export interface LessonWidening {
  readonly from: LessonScope;
  readonly to: LessonScope;
  readonly at: Date;
  readonly confirmedBy: readonly LessonId[];
  readonly note: string;
}

interface LessonFields extends LessonPlace {
  readonly id: LessonId;
  readonly component: LessonComponent | null;
  readonly change: LessonChange | null;
  readonly evidence: readonly LessonEvidence[];
  readonly supersededBy: LessonId | null;
  readonly widenings: readonly LessonWidening[];
  readonly createdAt: Date;
  readonly version: number;
}

// A lesson as a proposer may read it: its verdict from the evidence the proposer may see, never the gate's.
export interface VisibleLesson {
  readonly id: LessonId;
  readonly cue: string;
  readonly text: string;
  readonly verdict: LessonVerdict;
  readonly confidence: LessonConfidence;
  readonly notes: readonly string[];
  readonly lastEvidenceAt: Date;
}

// The gate's results and the pick it makes are never shown to proposers.
const GATE_SOURCES: readonly LessonSource[] = ['gate', 'pick'];

// What a search said of the candidate at the screen, the gate or the pick: its latest word replaces an earlier one, as when it withdraws a pick.
const STAGE_SOURCES: readonly LessonSource[] = ['screen', 'gate', 'pick'];

const latestOf = (evidence: readonly LessonEvidence[]): Date =>
  new Date(Math.max(...evidence.map((each) => each.at.getTime())));

const validated = (fields: LessonFields): LessonFields => {
  if (
    !nonEmpty(fields.failureMode.trim()) ||
    !nonEmpty(fields.cue.trim()) ||
    fields.evidence.length === 0 ||
    fields.version < 0
  ) {
    throw new InvalidLessonError(
      'needs a failure mode, a cue and at least one piece of evidence',
    );
  }
  if (fields.scope === 'station' && fields.stationId === null) {
    throw new InvalidLessonError('names the station it is scoped to');
  }
  if (
    fields.widenings.some(
      (each, at) =>
        each.confirmedBy.length === 0 ||
        LESSON_SCOPES.indexOf(each.to) !==
          LESSON_SCOPES.indexOf(each.from) - 1 ||
        each.to !== (itemAt(fields.widenings, at + 1)?.from ?? fields.scope),
    )
  ) {
    throw new InvalidLessonError(
      'widens one step at a time on lessons that confirm it, up to the scope it has',
    );
  }
  if (
    fields.evidence.some(
      (each) => GATE_SOURCES.includes(each.source) && each.proposerVisible,
    )
  ) {
    throw new InvalidLessonError('never shows proposers the gate’s results');
  }
  if (
    fields.evidence.some(
      (each) => each.confidence !== undefined && each.source !== 'canary',
    )
  ) {
    throw new InvalidLessonError(
      'takes a confidence from a canary only; other evidence’s follows from its source',
    );
  }
  if (fields.supersededBy?.equals(fields.id)) {
    throw new InvalidLessonError('is never superseded by itself');
  }

  return fields;
};

export class Lesson {
  private constructor(private readonly s: LessonFields) {}

  static learned(input: {
    id: LessonId;
    place: LessonPlace;
    component: LessonComponent | null;
    change: LessonChange | null;
    evidence: LessonEvidence;
    now: Date;
  }): Lesson {
    return new Lesson(
      validated({
        ...input.place,
        id: input.id,
        component: input.component,
        change: input.change,
        evidence: [input.evidence],
        supersededBy: null,
        widenings: [],
        createdAt: input.now,
        version: 0,
      }),
    );
  }

  static rehydrate(fields: LessonFields): Lesson {
    return new Lesson(validated(fields));
  }

  get id(): LessonId {
    return this.s.id;
  }

  get place(): LessonPlace {
    const { s } = this;

    return {
      workspaceId: s.workspaceId,
      teamId: s.teamId,
      lineId: s.lineId,
      stationId: s.stationId,
      scope: s.scope,
      kind: s.kind,
      failureMode: s.failureMode,
      cue: s.cue,
      patternId: s.patternId,
    };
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

  get stationId(): StationId | null {
    return this.s.stationId;
  }

  get scope(): LessonScope {
    return this.s.scope;
  }

  get kind(): LessonKind {
    return this.s.kind;
  }

  get failureMode(): string {
    return this.s.failureMode;
  }

  get component(): LessonComponent | null {
    return this.s.component;
  }

  get cue(): string {
    return this.s.cue;
  }

  get patternId(): PatternId | null {
    return this.s.patternId;
  }

  get change(): LessonChange | null {
    return this.s.change;
  }

  get evidence(): readonly LessonEvidence[] {
    return this.s.evidence;
  }

  get supersededBy(): LessonId | null {
    return this.s.supersededBy;
  }

  get widenings(): readonly LessonWidening[] {
    return this.s.widenings;
  }

  get createdAt(): Date {
    return this.s.createdAt;
  }

  get version(): number {
    return this.s.version;
  }

  get reading(): LessonReading {
    return readingOf(this.s.evidence);
  }

  get verdict(): LessonVerdict {
    return this.reading.verdict;
  }

  get confidence(): LessonConfidence {
    return this.reading.confidence;
  }

  get lesson(): string {
    return lessonTextOf(this.s.change, this.s.component, this.verdict);
  }

  get lastEvidenceAt(): Date {
    return latestOf(this.s.evidence);
  }

  // Lessons with the same key say the same thing, so only the strongest is read.
  get key(): string {
    return JSON.stringify([
      this.s.scope,
      this.scopedTo,
      this.s.failureMode,
      this.s.component,
      this.s.cue,
    ]);
  }

  private get scopedTo(): string {
    switch (this.s.scope) {
      case 'workspace':
        return this.s.workspaceId.value;
      case 'team':
        return this.s.teamId.value;
      case 'line':
        return this.s.lineId.value;
      case 'station':
        return this.s.stationId?.value ?? '';
    }
  }

  // Each piece of evidence counts once: a second report of the same thing is ignored, unless a search changed its word on the candidate.
  withEvidence(evidence: LessonEvidence): Lesson {
    const staged = STAGE_SOURCES.includes(evidence.source);
    const same = this.s.evidence.find(
      (each) => each.source === evidence.source && each.ref === evidence.ref,
    );

    if (
      same &&
      (!staged ||
        (same.finding === evidence.finding && same.note === evidence.note))
    ) {
      return this;
    }

    const kept = this.s.evidence.filter(
      (each) =>
        !(
          staged &&
          STAGE_SOURCES.includes(each.source) &&
          each.ref === evidence.ref
        ),
    );

    return new Lesson(validated({ ...this.s, evidence: [...kept, evidence] }));
  }

  holds(source: LessonEvidence['source'], ref: string): boolean {
    return this.s.evidence.some(
      (each) => each.source === source && each.ref === ref,
    );
  }

  supersede(by: LessonId | null): Lesson {
    const current = this.s.supersededBy;
    const same =
      by === null ? current === null : current !== null && by.equals(current);

    return same ? this : new Lesson(validated({ ...this.s, supersededBy: by }));
  }

  widened(widening: LessonWidening): Lesson {
    return new Lesson(
      validated({
        ...this.s,
        scope: widening.to,
        widenings: [...this.s.widenings, widening],
      }),
    );
  }

  // Null when a proposer may see none of its evidence.
  get visible(): VisibleLesson | null {
    const evidence = this.s.evidence.filter((each) => each.proposerVisible);

    if (evidence.length === 0) {
      return null;
    }

    const { verdict, confidence } = readingOf(evidence);

    return {
      id: this.s.id,
      cue: this.s.cue,
      text: lessonTextOf(this.s.change, this.s.component, verdict),
      verdict,
      confidence,
      notes: [
        ...evidence.map((each) => each.note),
        ...this.s.widenings.map((each) => each.note),
      ],
      lastEvidenceAt: latestOf(evidence),
    };
  }
}
