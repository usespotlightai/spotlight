import {
  aLesson,
  changeOf,
  evidenceOf,
  LEARNED_AT,
  PLACE,
} from '@maintenance/domain/aggregates/lesson.fake-spec';
import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { lessonPlaceOf } from '@maintenance/domain/services/lesson-rules';
import {
  defaultScopeOf,
  echoes,
  namesStationFile,
  wideningOf,
} from '@maintenance/domain/services/lesson-scope';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import type { LessonScope } from '@maintenance/domain/value-objects/lesson-evidence';
import { LessonId } from '@maintenance/domain/value-objects/lesson-id.vo';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { DAY_MS } from '@maintenance/domain/value-objects/usage-detector';
import {
  cpuMsOf,
  LINEAR_WITHIN_MS,
} from '@shared-kernel/domain/cpu-time.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { describe, expect, it } from 'vitest';

const STATION = StationId.of('station_build');

const REBASE =
  'When runs show: The agent hands off without rebasing on the latest main';

const correction = Pattern.ofCorrection({
  id: PatternId.of('pattern_1'),
  workspaceId: PLACE.workspaceId,
  teamId: PLACE.teamId,
  lineId: PLACE.lineId,
  key: 'key_1',
  summary: 'The agent hands off without rebasing on the latest main',
  type: 'station',
  member: {
    correctionId: CorrectionId.of('correction_1'),
    taskId: TaskId.of('task_1'),
    stationId: STATION,
    at: LEARNED_AT,
    by: 'person' as const,
    revert: false,
  },
  surfaces: true,
});

const helped = [
  evidenceOf({ source: 'before-after', ref: 'pr', finding: 'helped' }),
];

// A domain lesson of a line, at medium confidence unless told otherwise.
const onLine = (
  id: string,
  line: string,
  shape: {
    scope?: LessonScope;
    cue?: string;
    team?: string;
    pattern?: string;
    evidence?: ReturnType<typeof evidenceOf>[];
  } = {},
) =>
  aLesson({
    id,
    place: {
      scope: shape.scope ?? 'line',
      kind: 'domain',
      failureMode: 'correction',
      cue: shape.cue ?? REBASE,
      teamId: TeamId.of(shape.team ?? 'team_1'),
      lineId: LineId.of(line),
      stationId: StationId.of(`station_${line}`),
      patternId: PatternId.of(shape.pattern ?? `pattern_${id}`),
    },
    evidence: shape.evidence ?? helped,
  });

describe('where a lesson applies at first (DOP-45)', () => {
  it('places a correction’s domain lesson on its line and a usage pattern’s procedure lesson on its team, keeping the station it was learned at', () => {
    expect(
      lessonPlaceOf(correction, STATION, changeOf('cand_1')),
    ).toMatchObject({
      scope: 'line',
      kind: 'domain',
      lineId: PLACE.lineId,
      stationId: STATION,
    });
    expect(
      defaultScopeOf({
        kind: 'procedure',
        failureMode: 'failing-tool-call',
        cue: 'When runs show: The run calls bash, and the call fails',
        change: changeOf('cand_1'),
      }),
    ).toBe('team');
  });

  it('keeps a lesson at its station when its cue or change names the station’s own file, or its mode names the station’s own skill', () => {
    const change = (hypothesis: string) => ({
      ...changeOf('cand_1'),
      hypothesis,
    });

    expect(
      defaultScopeOf({
        kind: 'domain',
        failureMode: 'correction',
        cue: REBASE,
        change: change('Pointing at scripts/release.sh stops the drift.'),
      }),
    ).toBe('station');
    expect(
      defaultScopeOf({
        kind: 'procedure',
        failureMode: 'unused-skill',
        cue: 'When runs show: Spec had the skill deploy-runbook on 34 runs in a row',
        change: null,
      }),
    ).toBe('station');
    expect(
      defaultScopeOf({
        kind: 'domain',
        failureMode: 'correction',
        cue: REBASE,
        change: change('Saying it in AGENTS.md makes the agent rebase first.'),
      }),
    ).toBe('line');
  });

  it('tells a file or path from plain words', () => {
    expect(namesStationFile('Edit src/build/queue.ts first.')).toBe(true);
    expect(namesStationFile('Run ./gradlew before handing off.')).toBe(true);
    expect(namesStationFile('See config.yaml.')).toBe(true);
    expect(namesStationFile('Read .claude/skills/x/SKILL.md first.')).toBe(
      false,
    );
    expect(namesStationFile('Pass/fail is read e.g. from the logs.')).toBe(
      false,
    );
  });
});

describe('widening a lesson on evidence from elsewhere (DOP-45)', () => {
  const NOW = new Date(LEARNED_AT.getTime() + 1000);

  it('widens a line’s lesson to its team when another line of the team learned the same with medium confidence, and records why', () => {
    const lesson = onLine('b', 'line_b');
    const other = onLine('a', 'line_a', {
      cue: 'When runs show: Agent opens the hand-off before rebasing onto latest main',
    });

    expect(wideningOf(lesson, [lesson, other], NOW)).toEqual({
      from: 'line',
      to: 'team',
      at: NOW,
      confirmedBy: [other.id],
      note: 'Widened from its line to its team: 2 lines learned the same independently.',
    });
  });

  it('widens one step only, a team’s lesson to the workspace only when another team learned the same', () => {
    const team = onLine('b', 'line_b', { scope: 'team' });

    expect(wideningOf(team, [onLine('a', 'line_a')], NOW)).toBeNull();
    // Another team's line confirms nothing until that team holds the lesson too.
    expect(
      wideningOf(team, [onLine('c', 'line_c', { team: 'team_2' })], NOW),
    ).toBeNull();
    expect(
      wideningOf(
        team,
        [onLine('c', 'line_c', { team: 'team_2', scope: 'team' })],
        NOW,
      ),
    ).toMatchObject({ from: 'team', to: 'workspace' });
  });

  it('keeps a lesson where it is without independent, confident, alike evidence, or when a wider one already covers it', () => {
    const lesson = onLine('b', 'line_b');
    const low = [evidenceOf()];

    expect(wideningOf(lesson, [], NOW)).toBeNull();
    expect(
      wideningOf(lesson, [onLine('a', 'line_a', { evidence: low })], NOW),
    ).toBeNull();
    expect(
      wideningOf(
        onLine('b', 'line_b', { evidence: low }),
        [onLine('a', 'line_a')],
        NOW,
      ),
    ).toBeNull();
    expect(
      wideningOf(
        lesson,
        [
          onLine('a', 'line_a', {
            cue: 'When runs show: Tests run in the wrong order',
          }),
        ],
        NOW,
      ),
    ).toBeNull();
    expect(
      wideningOf(lesson, [onLine('a', 'line_b', { cue: REBASE })], NOW),
    ).toBeNull();
    expect(
      wideningOf(lesson, [onLine('a', 'line_a', { team: 'team_2' })], NOW),
    ).toBeNull();
    expect(
      wideningOf(
        lesson,
        [onLine('a', 'line_a'), onLine('t', 'line_c', { scope: 'team' })],
        NOW,
      ),
    ).toBeNull();
  });

  it('counts only peers of other patterns that hold elsewhere and stand, and is not held back by a weak wider lesson', () => {
    const lesson = onLine('b', 'line_b');

    expect(
      wideningOf(
        lesson,
        [onLine('a', 'line_a', { pattern: 'pattern_b' })],
        NOW,
      ),
    ).toBeNull();
    expect(
      wideningOf(
        lesson,
        [onLine('a', 'line_a').supersede(LessonId.of('lesson_x'))],
        NOW,
      ),
    ).toBeNull();
    expect(
      wideningOf(
        lesson,
        [onLine('a', 'line_a', { cue: `${REBASE} in scripts/release.sh` })],
        NOW,
      ),
    ).toBeNull();
    expect(
      wideningOf(
        lesson,
        [
          onLine('a', 'line_a'),
          onLine('t', 'line_c', { scope: 'team', evidence: [evidenceOf()] }),
        ],
        NOW,
      ),
    ).toMatchObject({ to: 'team' });
  });

  it('hears one lesson in another only when both teach the same about one failure, in cues that share three words and half of the shorter one', () => {
    const cued = (cue: string) => aLesson({ place: { cue } });
    const lesson = cued('alpha bravo charlie delta echo foxtrot');

    expect(echoes(lesson, cued('alpha bravo charlie golf hotel india'))).toBe(
      true,
    );
    expect(
      echoes(lesson, cued('alpha bravo golf hotel india juliet kilo')),
    ).toBe(false);
    expect(
      echoes(lesson, cued('alpha bravo charlie golf hotel india juliet')),
    ).toBe(true);
    expect(
      echoes(
        cued('alpha bravo charlie delta echo foxtrot lima'),
        cued('alpha bravo charlie golf hotel india juliet'),
      ),
    ).toBe(false);
    // Words such as “when” and “the” do not count, nor do words of one or two letters.
    expect(
      echoes(cued('alpha when the only an'), cued('alpha when the only an')),
    ).toBe(false);
    expect(echoes(cued('alpha bravo to in'), cued('alpha bravo to in'))).toBe(
      false,
    );
  });

  it('hears no lesson in one of another kind, failure mode, component or verdict', () => {
    const lesson = aLesson();

    expect(echoes(lesson, aLesson())).toBe(true);

    for (const other of [
      aLesson({ place: { kind: 'domain' } }),
      aLesson({ place: { failureMode: 'retry-loop' } }),
      aLesson({ component: 'skill' }),
      aLesson({ evidence: [evidenceOf({ finding: 'hurt' })] }),
    ]) {
      expect(echoes(lesson, other)).toBe(false);
      expect(echoes(other, lesson)).toBe(false);
    }
  });

  it('takes no confirmation from a lesson too stale to show in a brief', () => {
    const later = new Date(LEARNED_AT.getTime() + 91 * DAY_MS);
    const fresh = onLine('b', 'line_b', {
      evidence: [
        evidenceOf({
          source: 'before-after',
          ref: 'pr',
          finding: 'helped',
          at: later,
        }),
      ],
    });

    expect(wideningOf(fresh, [onLine('a', 'line_a')], later)).toBeNull();
  });

  it('reads a long word of punctuation quickly', () => {
    expect(
      cpuMsOf(() => {
        expect(namesStationFile(`${'.'.repeat(100_000)}a`)).toBe(false);
      }),
    ).toBeLessThan(LINEAR_WITHIN_MS);
  });
});
