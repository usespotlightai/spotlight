import { Lesson } from '@maintenance/domain/aggregates/lesson.aggregate';
import {
  aLesson,
  evidenceOf,
  LEARNED_AT,
  PLACE,
} from '@maintenance/domain/aggregates/lesson.fake-spec';
import { InvalidLessonError } from '@maintenance/domain/exceptions/invalid-lesson.error';
import { LessonId } from '@maintenance/domain/value-objects/lesson-id.vo';
import { describe, expect, it } from 'vitest';

const later = (minutes: number): Date =>
  new Date(LEARNED_AT.getTime() + minutes * 60_000);

describe('a lesson', () => {
  it('derives its verdict and confidence from the strongest evidence, the newest among equals, and only a canary gives high', () => {
    const picked = aLesson({
      evidence: [
        evidenceOf(),
        evidenceOf({
          source: 'pick',
          proposerVisible: false,
          finding: 'helped',
          at: later(1),
        }),
      ],
    });

    expect(picked).toMatchObject({ verdict: 'helped', confidence: 'medium' });

    const worse = picked.withEvidence(
      evidenceOf({
        source: 'before-after',
        ref: 'pr_1',
        finding: 'hurt',
        at: later(2),
      }),
    );

    expect(worse).toMatchObject({ verdict: 'hurt', confidence: 'medium' });

    const canary = worse.withEvidence(
      evidenceOf({
        source: 'canary',
        ref: 'canary_1',
        finding: 'helped',
        at: later(3),
      }),
    );

    expect(canary).toMatchObject({ verdict: 'helped', confidence: 'high' });
    expect(
      canary.withEvidence(
        evidenceOf({
          source: 'recurrence',
          ref: 'again',
          finding: 'no-effect',
          at: later(4),
        }),
      ),
    ).toMatchObject({ verdict: 'helped', confidence: 'high' });
  });

  it('is confounded and low with nothing that decides, and after a revert for another cause', () => {
    expect(
      aLesson({
        evidence: [evidenceOf({ source: 'pull-request', finding: null })],
      }),
    ).toMatchObject({ verdict: 'confounded', confidence: 'low' });
    expect(
      aLesson({
        evidence: [
          evidenceOf({
            source: 'pick',
            proposerVisible: false,
            finding: 'helped',
          }),
          evidenceOf({
            source: 'revert',
            ref: 'revert_1',
            finding: 'confounded',
            at: later(1),
          }),
        ],
      }),
    ).toMatchObject({ verdict: 'confounded', confidence: 'low' });
  });

  it('counts the same evidence once, and takes a search’s latest word on the candidate, as when it withdraws a pick', () => {
    const lesson = aLesson();

    expect(lesson.withEvidence(evidenceOf())).toBe(lesson);
    expect(lesson.holds('screen', 'search_1')).toBe(true);

    const picked = aLesson({
      evidence: [
        evidenceOf({
          source: 'pick',
          proposerVisible: false,
          finding: 'helped',
        }),
      ],
    });
    const withdrawn = picked.withEvidence(
      evidenceOf({ source: 'gate', proposerVisible: false }),
    );

    expect(withdrawn.evidence.map((each) => each.source)).toEqual(['gate']);
    expect(withdrawn).toMatchObject({
      verdict: 'inconclusive',
      confidence: 'low',
    });
  });

  it('keeps the evidence of two searches apart, and that of a merge from both', () => {
    const lesson = aLesson({
      evidence: [
        evidenceOf(),
        evidenceOf({ ref: 'search_2' }),
        evidenceOf({ source: 'merge', ref: 'search_1' }),
        evidenceOf({ source: 'merge', ref: 'merge_2' }),
      ],
    });

    expect(lesson.evidence.map(({ source, ref }) => [source, ref])).toEqual([
      ['screen', 'search_1'],
      ['screen', 'search_2'],
      ['merge', 'search_1'],
      ['merge', 'merge_2'],
    ]);
    expect(lesson.holds('merge', 'search_2')).toBe(false);
  });

  it('takes a search’s changed word on the same stage, and ignores the same word again', () => {
    const gate = evidenceOf({ source: 'gate', proposerVisible: false });
    const lesson = aLesson({ evidence: [gate] });
    const regressed = lesson.withEvidence({
      ...gate,
      finding: 'hurt',
      note: 'Broke the station.',
    });

    expect(lesson.withEvidence(gate)).toBe(lesson);
    expect(lesson.withEvidence({ ...gate, finding: 'hurt' }).verdict).toBe(
      'hurt',
    );
    expect(regressed.evidence).toHaveLength(1);
    expect(regressed).toMatchObject({ verdict: 'hurt', confidence: 'medium' });
  });

  it('lets a medium canary pass outrank a pick but not a strict canary, and takes a confidence from a canary only', () => {
    const likely = evidenceOf({
      source: 'canary',
      ref: 'canary_1',
      finding: 'helped',
      confidence: 'medium',
      at: later(1),
    });
    const lesson = aLesson({
      evidence: [
        evidenceOf({
          source: 'pick',
          proposerVisible: false,
          finding: 'helped',
        }),
        likely,
      ],
    });

    expect(lesson).toMatchObject({ verdict: 'helped', confidence: 'medium' });
    expect(
      lesson.withEvidence(
        evidenceOf({
          source: 'canary',
          ref: 'canary_0',
          finding: 'hurt',
          at: LEARNED_AT,
        }),
      ),
    ).toMatchObject({ verdict: 'hurt', confidence: 'high' });
    expect(() =>
      aLesson().withEvidence(
        evidenceOf({ ref: 'search_2', confidence: 'high' }),
      ),
    ).toThrow(InvalidLessonError);
    // A canary recorded before canaries had a confidence: unclear reads medium, any other end high.
    expect(
      aLesson({
        evidence: [
          evidenceOf({
            source: 'canary',
            ref: 'canary_old',
            finding: 'inconclusive',
          }),
        ],
      }),
    ).toMatchObject({ verdict: 'inconclusive', confidence: 'medium' });
  });

  it('never shows proposers the gate’s results or its pick', () => {
    expect(() =>
      aLesson({ evidence: [evidenceOf({ source: 'gate' })] }),
    ).toThrow(InvalidLessonError);
    expect(() =>
      aLesson().withEvidence(
        evidenceOf({ source: 'pick', ref: 'search_2', finding: 'helped' }),
      ),
    ).toThrow(InvalidLessonError);
  });

  it('shows a proposer only what it may see, with the verdict that evidence gives', () => {
    const lesson = aLesson({
      evidence: [
        evidenceOf(),
        evidenceOf({
          source: 'gate',
          ref: 'search_2',
          proposerVisible: false,
          finding: 'hurt',
          note: 'Broke the station on held-out tasks.',
        }),
      ],
    });

    expect(lesson).toMatchObject({ verdict: 'hurt', confidence: 'medium' });
    expect(lesson.visible).toMatchObject({
      verdict: 'inconclusive',
      confidence: 'low',
      notes: ['Dropped at the quick screen.'],
      text: 'Not shown either way: a change to the prompt (Naming the shell tool in the prompt stops the bash calls (cand_1).)',
    });
    expect(
      aLesson({
        evidence: [evidenceOf({ source: 'pick', proposerVisible: false })],
      }).visible,
    ).toBeNull();
  });

  it('keys on scope, station, failure mode, component and cue, so lessons about other changes of the same kind share it', () => {
    expect(aLesson({ id: 'one' }).key).toBe(
      aLesson({ id: 'two', change: null }).key,
    );
    expect(aLesson().key).not.toBe(aLesson({ component: 'tools' }).key);
    expect(aLesson().key).not.toBe(
      aLesson({ place: { cue: 'When runs show: other' } }).key,
    );
  });

  it('is superseded by another lesson, never by itself, and needs a station when scoped to one', () => {
    const lesson = aLesson();
    const by = LessonId.of('lesson_2');

    expect(lesson.supersede(by).supersededBy).toEqual(by);
    expect(lesson.supersede(null)).toBe(lesson);
    expect(() => lesson.supersede(lesson.id)).toThrow(InvalidLessonError);
    expect(() =>
      Lesson.learned({
        id: LessonId.of('lesson_3'),
        place: { ...PLACE, stationId: null },
        component: null,
        change: null,
        evidence: evidenceOf(),
        now: LEARNED_AT,
      }),
    ).toThrow(InvalidLessonError);
  });

  it('keeps the station it was learned at when scoped wider, and widens one step at a time with its reason shown (DOP-45)', () => {
    const line = aLesson({ place: { scope: 'line' } });
    const widening = {
      from: 'line' as const,
      to: 'team' as const,
      at: LEARNED_AT,
      confirmedBy: [LessonId.of('lesson_2')],
      note: 'Widened from its line to its team: 2 lines learned the same independently.',
    };
    const team = line.widened(widening);

    expect(line.stationId).toEqual(PLACE.stationId);
    expect(team).toMatchObject({ scope: 'team', widenings: [widening] });
    expect(team.visible?.notes).toContain(widening.note);
    expect(() => line.widened({ ...widening, to: 'workspace' })).toThrow(
      InvalidLessonError,
    );
    expect(() => team.widened(widening)).toThrow(InvalidLessonError);
    expect(() => line.widened({ ...widening, confirmedBy: [] })).toThrow(
      InvalidLessonError,
    );
  });
});
