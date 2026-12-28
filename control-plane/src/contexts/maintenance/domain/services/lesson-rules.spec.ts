import { changeOf } from '@maintenance/domain/aggregates/lesson.fake-spec';
import { untakenVerdictOf } from '@maintenance/domain/services/config-change-verdict';
import {
  beforeAfterEvidence,
  componentOf,
  lessonRecordsOf,
  recurrenceEvidence,
  revertNamesEffect,
} from '@maintenance/domain/services/lesson-rules';
import { readingOf } from '@maintenance/domain/value-objects/lesson-evidence';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { SearchOutcome } from '@maintenance/domain/value-objects/search-outcome';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { describe, expect, it } from 'vitest';

const ENDED = new Date('2026-12-01T10:00:00.000Z');
const MERGED = new Date('2026-12-02T10:00:00.000Z');
const PR = 'https://github.com/acme/config/pull/7';

const outcome = (shape: Partial<SearchOutcome> = {}): SearchOutcome => ({
  searchId: 'search_1',
  stationId: StationId.of('station_build'),
  patternIds: [PatternId.of('pattern_1')],
  endedAt: ENDED,
  notReplayProvable: null,
  candidates: [],
  pullRequest: null,
  canary: null,
  ...shape,
});

const recordsOf = (shape: Partial<SearchOutcome>) =>
  lessonRecordsOf(outcome(shape)).map(({ change, evidence }) => ({
    candidateId: change?.candidateId ?? null,
    source: evidence.source,
    finding: evidence.finding,
    proposerVisible: evidence.proposerVisible,
  }));

describe('the update rules of the lessons store', () => {
  it('records a seed that does not reproduce the failure as a lesson on the pattern itself', () => {
    expect(
      lessonRecordsOf(
        outcome({ notReplayProvable: 'A replay cannot prove a fix.' }),
      ),
    ).toEqual([
      {
        change: null,
        evidence: {
          source: 'seed',
          ref: 'search_1',
          at: ENDED,
          proposerVisible: true,
          finding: 'inconclusive',
          note: 'A replay cannot prove a fix.',
        },
      },
    ]);
  });

  it('records the screen as inconclusive, and keeps every gate result and the pick from proposers', () => {
    expect(
      recordsOf({
        candidates: [
          { change: changeOf('cand_screen'), stage: 'screened-out' },
          { change: changeOf('cand_a'), stage: 'gate-failed' },
          { change: changeOf('cand_b'), stage: 'gate-regressed' },
          { change: changeOf('cand_held'), stage: 'not-picked' },
          { change: changeOf('cand_pick'), stage: 'picked' },
        ],
      }),
    ).toEqual([
      {
        candidateId: 'cand_screen',
        source: 'screen',
        finding: 'inconclusive',
        proposerVisible: true,
      },
      {
        candidateId: 'cand_a',
        source: 'gate',
        finding: 'inconclusive',
        proposerVisible: false,
      },
      {
        candidateId: 'cand_b',
        source: 'gate',
        finding: 'hurt',
        proposerVisible: false,
      },
      {
        candidateId: 'cand_held',
        source: 'gate',
        finding: 'inconclusive',
        proposerVisible: false,
      },
      {
        candidateId: 'cand_pick',
        source: 'pick',
        finding: 'helped',
        proposerVisible: false,
      },
    ]);
  });

  it('notes why a person declined the pull request, and nothing while it is open', () => {
    const picked = { change: changeOf('cand_pick'), stage: 'picked' as const };
    const closed = lessonRecordsOf(
      outcome({
        candidates: [picked],
        pullRequest: {
          candidateId: 'cand_pick',
          ref: PR,
          state: 'closed',
          reason: `A person closed the config pull request ${PR} without merging it.`,
          at: MERGED,
          revert: null,
          canaryRoute: null,
        },
      }),
    );

    expect(closed[1]?.evidence).toEqual({
      source: 'pull-request',
      ref: PR,
      at: MERGED,
      proposerVisible: true,
      finding: null,
      note: `A person closed the config pull request ${PR} without merging it.`,
    });
    expect(
      recordsOf({
        candidates: [picked],
        pullRequest: {
          candidateId: 'cand_pick',
          ref: PR,
          state: 'open',
          reason: null,
          at: MERGED,
          revert: null,
          canaryRoute: null,
        },
      }),
    ).toHaveLength(1);
  });

  it('records an unused skill’s removal merged without a canary as helped, and notes a person’s merge without one (DOP-16)', () => {
    const mergedVia = (canaryRoute: 'unused-removal' | 'person' | 'canary') =>
      lessonRecordsOf(
        outcome({
          candidates: [{ change: changeOf('cand_pick'), stage: 'picked' }],
          pullRequest: {
            candidateId: 'cand_pick',
            ref: PR,
            state: 'merged',
            reason: null,
            at: MERGED,
            revert: null,
            canaryRoute,
          },
        }),
      )[1]?.evidence;

    expect(mergedVia('unused-removal')).toMatchObject({
      source: 'merge',
      finding: 'helped',
      note: `Merged in ${PR} without a canary: it only removed skills no run used, gate (b) bounded its loss on the control tasks, and no canary could decide at the station’s volume.`,
    });
    expect(mergedVia('person')).toMatchObject({
      finding: null,
      note: `Merged in ${PR} on a person’s judgement, without a canary: the line ran none, none could decide at the station’s volume, or its branch held another commit than the one Spotlight wrote.`,
    });
    expect(mergedVia('canary')).toMatchObject({
      finding: null,
      note: `Merged in ${PR}.`,
    });
  });

  it('counts a revert against the change only when its reason names the change’s effect', () => {
    const reverted = (reason: string | null) =>
      recordsOf({
        candidates: [{ change: changeOf('cand_pick'), stage: 'picked' }],
        pullRequest: {
          candidateId: 'cand_pick',
          ref: PR,
          state: 'merged',
          reason: null,
          at: MERGED,
          revert: { at: MERGED, by: `${PR}0`, reason },
          canaryRoute: null,
        },
      }).slice(1);

    expect(reverted('Builds stalled more after it.')).toEqual([
      expect.objectContaining({ source: 'merge', finding: null }),
      expect.objectContaining({ source: 'revert', finding: 'hurt' }),
    ]);
    expect(reverted('Moving the config to another repository.')[1]).toEqual(
      expect.objectContaining({ source: 'revert', finding: 'confounded' }),
    );
    expect(reverted(null)[1]).toEqual(
      expect.objectContaining({ finding: 'confounded' }),
    );
    expect(revertNamesEffect('it made things worse')).toBe(true);
    expect(revertNamesEffect('wrong branch')).toBe(false);
    expect(revertNamesEffect('CI failed on main, caused by a conflict')).toBe(
      false,
    );
  });

  it('reads a canary at its own confidence: a strict pass helped/high, a likely pass helped/medium, an unclear end inconclusive/medium, harm hurt/high, and nothing for another end', () => {
    const canary = (
      result: 'passed' | 'worse' | 'inconclusive' | 'other',
      confidence: 'high' | 'medium',
    ) => {
      const evidence = lessonRecordsOf(
        outcome({
          candidates: [{ change: changeOf('cand_pick'), stage: 'picked' }],
          canary: {
            id: 'canary_1',
            candidateId: 'cand_pick',
            result,
            confidence,
            at: MERGED,
          },
        }),
      )
        .slice(1)
        .map((each) => each.evidence);
      const { verdict, confidence: read } = readingOf(evidence);

      return evidence.length === 0 ? null : { verdict, confidence: read };
    };

    expect(canary('passed', 'high')).toEqual({
      verdict: 'helped',
      confidence: 'high',
    });
    expect(canary('passed', 'medium')).toEqual({
      verdict: 'helped',
      confidence: 'medium',
    });
    expect(canary('inconclusive', 'medium')).toEqual({
      verdict: 'inconclusive',
      confidence: 'medium',
    });
    expect(canary('worse', 'high')).toEqual({
      verdict: 'hurt',
      confidence: 'high',
    });
    expect(canary('other', 'high')).toBeNull();
  });

  it('reads a before/after verdict as live evidence, and a recurrence as no effect', () => {
    const verdict = {
      confidence: 'medium' as const,
      before: { count: 6, runs: 40 },
      after: { count: 1, runs: 42 },
      pValue: 0.04,
      at: MERGED,
    };

    expect(beforeAfterEvidence(PR, { ...verdict, kind: 'worse' })).toEqual(
      expect.objectContaining({
        source: 'before-after',
        ref: PR,
        finding: 'hurt',
        proposerVisible: true,
      }),
    );
    expect(beforeAfterEvidence(PR, { ...verdict, kind: 'unmeasured' })).toBe(
      null,
    );
    // No run came after the change, so it says nothing about it (DOP-51).
    expect(
      beforeAfterEvidence(PR, {
        ...verdict,
        after: { count: 0, runs: 0 },
        kind: 'not-exercised',
      }),
    ).toBeNull();
    expect(
      beforeAfterEvidence(PR, untakenVerdictOf('not-seen', MERGED, false)),
    ).toBeNull();
    expect(
      beforeAfterEvidence(PR, { ...verdict, kind: 'worse', sinceTake: true })
        ?.note,
    ).toBe(
      'The pattern came back 6 times in the four weeks before the merge and 1 since the station took the change (worse).',
    );
    expect(
      beforeAfterEvidence(PR, {
        ...verdict,
        kind: 'worse',
        counts: 'station-corrections',
      }),
    ).toMatchObject({
      finding: 'confounded',
      note: 'Corrected runs at the station: 6 in the four weeks before the merge and 1 after (worse).',
    });
    expect(
      beforeAfterEvidence(PR, {
        ...verdict,
        kind: 'inconclusive',
        counts: 'station-corrections',
      }),
    ).toBeNull();
    expect(recurrenceEvidence(PR, MERGED)).toEqual(
      expect.objectContaining({ source: 'recurrence', finding: 'no-effect' }),
    );
  });

  it('takes an early before/after verdict as the same evidence, and says how many days after it read (DOP-23)', () => {
    expect(
      beforeAfterEvidence(PR, {
        kind: 'helped',
        confidence: 'medium',
        before: { count: 16, runs: 16 },
        after: { count: 0, runs: 20 },
        pValue: null,
        at: MERGED,
        afterDays: 3,
      }),
    ).toMatchObject({
      finding: 'helped',
      note: 'The pattern came back 16 times in the four weeks before the merge and 0 in the 3 days after (helped).',
    });
  });

  it('names the component by the first part of the config a change touched', () => {
    expect(componentOf(changeOf('c').diff)).toBe('prompt');
    expect(
      componentOf([
        { part: 'judge', name: null, kind: 'changed', was: null, now: null },
        { part: 'skills', name: 'x', kind: 'added', was: null, now: null },
      ]),
    ).toBe('skill');
    expect(componentOf([])).toBeNull();
  });
});
