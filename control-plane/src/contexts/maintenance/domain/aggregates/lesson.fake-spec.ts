import {
  Lesson,
  type LessonPlace,
} from '@maintenance/domain/aggregates/lesson.aggregate';
import type {
  LessonComponent,
  LessonEvidence,
} from '@maintenance/domain/value-objects/lesson-evidence';
import { LessonId } from '@maintenance/domain/value-objects/lesson-id.vo';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { LessonChange } from '@maintenance/domain/value-objects/search-outcome';
import { firstOf } from '@shared-kernel/domain/item-at';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const LEARNED_AT = new Date('2026-12-01T10:00:00.000Z');

export const PLACE: LessonPlace = {
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  lineId: LineId.of('line_1'),
  stationId: StationId.of('station_build'),
  scope: 'station',
  kind: 'procedure',
  failureMode: 'failing-tool-call',
  cue: 'When runs show: The run calls bash, and the call fails',
  patternId: PatternId.of('pattern_1'),
};

export const changeOf = (candidateId: string): LessonChange => ({
  candidateId,
  hypothesis: `Naming the shell tool in the prompt stops the bash calls (${candidateId}). It also helps setup.`,
  diff: [
    {
      part: 'prompt',
      name: null,
      kind: 'changed',
      was: 'Build it.',
      now: 'Build it with the shell tool.',
    },
  ],
});

export const evidenceOf = (
  shape: Partial<LessonEvidence> = {},
): LessonEvidence => ({
  source: 'screen',
  ref: 'search_1',
  at: LEARNED_AT,
  proposerVisible: true,
  finding: 'inconclusive',
  note: 'Dropped at the quick screen.',
  ...shape,
});

export const aLesson = (
  shape: {
    id?: string;
    place?: Partial<LessonPlace>;
    component?: LessonComponent | null;
    change?: LessonChange | null;
    evidence?: readonly LessonEvidence[];
  } = {},
): Lesson => {
  const evidence = shape.evidence ?? [evidenceOf()];
  const rest = evidence.slice(1);

  return rest.reduce(
    (lesson, each) => lesson.withEvidence(each),
    Lesson.learned({
      id: LessonId.of(shape.id ?? 'lesson_1'),
      place: { ...PLACE, ...shape.place },
      component: shape.component === undefined ? 'prompt' : shape.component,
      change: shape.change === undefined ? changeOf('cand_1') : shape.change,
      evidence: firstOf(evidence) ?? evidenceOf(),
      now: LEARNED_AT,
    }),
  );
};
