import { describe, expect, it } from 'vitest';

import {
  formatGain,
  formatState,
  gainSignificanceNote,
  healthReadingsOf,
  type SetHealth,
  stateNote,
} from '@/lib/replay-words';

const NEVER_READ: SetHealth = {
  noise: null,
  saturation: null,
  judge: null,
  checks: null,
  oracle: null,
};

describe('replay words', () => {
  it('names a reached ceiling as such, and says what it means', () => {
    expect(formatState('ceiling-reached')).toBe('Ceiling reached');
    expect(stateNote('ceiling-reached')).toBe(
      'The replay reached its ceiling. No more runs start.',
    );
    expect(stateNote('finished')).toBeNull();
    expect(stateNote('stopped', 'judge-changed')).toBe(
      "The team's judge changed. No more runs start.",
    );
  });

  it('shows a gain in points', () => {
    const pointsOf = (gain: number, minGain = 0.05) =>
      formatGain({ gain, minGain });

    expect(pointsOf(0.12)).toBe('+12 pts');
    expect(pointsOf(-0.031)).toBe('−3 pts');
    expect(pointsOf(0)).toBe('0 pts');
  });

  it('shows a gain on its side of the minimum it is read against', () => {
    const near = {
      gain: 0.048,
      low: 0.01,
      high: 0.08,
      significance: 'within-noise',
      minGain: 0.05,
      tasks: 12,
    } as const;

    expect(formatGain(near)).toBe('+4.8 pts');
    expect(formatGain({ gain: -0.048, minGain: 0.05 })).toBe('−4.8 pts');
    expect(formatGain({ gain: 0.05, minGain: 0.05 })).toBe('+5 pts');
    expect(
      gainSignificanceNote({ ...near, minGain: 0.075 }).rows,
    ).toContainEqual(['Minimum real gain', '+7.5 pts']);
  });

  it('shows how far success moved on its side of the minimum gain', () => {
    const [noise] = healthReadingsOf(
      {
        ...NEVER_READ,
        noise: {
          replayId: 'r',
          fingerprint: 'f',
          repeats: 3,
          perRepeat: [0.5, 0.553],
          spread: 0.053,
          flippedTasks: [],
          measuredAt: '2026-10-02T09:00:00.000Z',
          noisyInOneRepeat: true,
        },
      },
      0.05,
    );

    expect(noise.text).toBe('5.3 pts');
  });

  it('shows how often the judge agrees with itself on its side of the bar, as the refusal of a search does', () => {
    const textOf = (agreed: number, compared: number) =>
      healthReadingsOf(
        {
          ...NEVER_READ,
          judge: {
            replayId: 'r',
            compared,
            agreed,
            pending: 0,
            agreement: agreed / compared,
            unstable: agreed / compared < 0.8,
            unread: false,
            unstableBelow: 0.8,
          },
        },
        0.05,
      ).find((each) => each.key === 'judge')?.text;

    expect(textOf(35, 44)).toBe('Same verdict on 79.5% of 44 changes');
    expect(textOf(4, 5)).toBe('Same verdict on 80% of 5 changes');
    expect(textOf(2, 3)).toBe('Same verdict on 67% of 3 changes');
  });

  it('says plainly that a set’s health was never read, and how to read it', () => {
    const readings = healthReadingsOf(NEVER_READ, 0.05);

    expect(readings.map((each) => [each.label, each.text, each.tone])).toEqual([
      ['Noise', 'Not measured', 'unknown'],
      ['Room to improve', 'Not measured', 'unknown'],
      ['Judge agreeing with itself', 'Not checked', 'unknown'],
      ['Flaky checks', 'Not checked', 'unknown'],
    ]);
    expect(readings[2]?.advice).toMatch(
      /^The first baseline of the live config judges each change twice/,
    );
  });

  it('takes whether the noise is too wide from the server', () => {
    const [noise] = healthReadingsOf(
      {
        ...NEVER_READ,
        noise: {
          replayId: 'r',
          fingerprint: 'f',
          repeats: 3,
          perRepeat: [0.5, 0.56],
          spread: 0.06,
          flippedTasks: [],
          measuredAt: '2026-10-02T09:00:00.000Z',
          noisyInOneRepeat: false,
        },
      },
      0.05,
    );

    expect(noise.tone).toBe('good');
    expect(noise.advice).toBe(
      'The live config replayed each run 3 times, unchanged. Its success moved 6 pts between repeats. If a search replays each run once, it can tell a +5 pts gain from chance.',
    );
  });

  it('reads an unhealthy set line by line, each with what to do', () => {
    const readings = healthReadingsOf(
      {
        noise: {
          replayId: 'r',
          fingerprint: 'f',
          repeats: 3,
          perRepeat: [0.5, 0.6, 0.7],
          spread: 0.2,
          flippedTasks: [],
          measuredAt: '2026-10-02T09:00:00.000Z',
          noisyInOneRepeat: true,
        },
        saturation: {
          replayId: 'r',
          rate: 0.97,
          interval: null,
          saturated: true,
          measuredAt: '2026-10-02T09:00:00.000Z',
        },
        judge: {
          replayId: 'r',
          compared: 10,
          agreed: 7,
          pending: 2,
          agreement: 0.7,
          unstable: true,
          unread: false,
          unstableBelow: 0.8,
        },
        checks: {
          replayId: 'r',
          rechecked: 12,
          pending: 0,
          flaky: [
            {
              taskId: 't',
              originalRunId: 'o',
              runId: 'n',
              first: 'passed',
              recheck: 'failed',
            },
          ],
        },
        oracle: {
          replayId: 'o',
          candidateId: 'c',
          repeats: 1,
          state: 'finished',
          referenceReplayId: 'r',
          referenceState: 'finished',
          answered: 6,
          live: 0.95,
          withAnswer: 0.97,
          gain: {
            gain: 0.02,
            low: -0.05,
            high: 0.08,
            significance: 'within-noise',
            minGain: 0.05,
            tasks: 6,
          },
          roomToImprove: false,
        },
      },
      0.05,
    );

    expect(readings.map((each) => [each.text, each.tone])).toEqual([
      ['20 pts', 'bad'],
      ['Little: +2 pts with the answer', 'bad'],
      ['Same verdict on 70% of 10 changes', 'bad'],
      ['1 of 12 changes flipped', 'bad'],
    ]);
    expect(readings[0]?.advice).toBe(
      'The live config replayed each run 3 times, unchanged. Its success moved 20 pts between repeats. If a search replays each run once, it can’t tell a +5 pts gain from chance. Search with more repeats per run, or raise the line’s minimum real gain.',
    );
    expect(readings[0]?.rows).toEqual([
      ['Repeats', '3'],
      ['Success per repeat', '50%, 60%, 70%'],
      ['Tasks that flipped', '0 tasks'],
      ['Minimum real gain', '+5 pts'],
    ]);
    expect(readings[1]?.advice).toMatch(
      /^Live config: 95% on 6 runs\. With the answer: 97%\. Even the answer barely helps\./,
    );
    expect(readings[2]?.advice).toBe(
      'So far, the verdicts are partly chance. Please leave the claims as they are until all second judgings are in. 2 second judgings are still to come.',
    );
  });

  it('says what to do once no second judging can still read the judge, and that it judges again while one can', () => {
    const judge = {
      replayId: 'r',
      compared: 0,
      agreed: 0,
      pending: 0,
      agreement: null,
      unstable: false,
      unread: true,
      unstableBelow: 0.8,
    };
    const judgeOf = (read: Partial<typeof judge>) =>
      healthReadingsOf(
        { ...NEVER_READ, judge: { ...judge, ...read } },
        0.05,
      ).find((each) => each.key === 'judge');

    expect(judgeOf({})).toMatchObject({ text: 'Couldn’t read', tone: 'bad' });
    expect(judgeOf({})?.advice).toMatch(
      /Start a calibration of the station to measure this again\.$/,
    );
    expect(judgeOf({ pending: 3, unread: false })).toMatchObject({
      text: 'Judging again',
      tone: 'pending',
    });
  });

  it('reads the room a set leaves from the live config handed each run’s answer', () => {
    const oracle: NonNullable<SetHealth['oracle']> = {
      replayId: 'o',
      candidateId: 'c',
      repeats: 1,
      state: 'finished',
      referenceReplayId: 'r',
      referenceState: 'finished',
      answered: 5,
      live: 0.6,
      withAnswer: 0.8,
      gain: {
        gain: 0.2,
        low: 0.04,
        high: 0.4,
        significance: 'better',
        minGain: 0.05,
        tasks: 5,
      },
      roomToImprove: true,
    };
    const roomOf = (read: Partial<NonNullable<SetHealth['oracle']>>) =>
      healthReadingsOf(
        { ...NEVER_READ, oracle: { ...oracle, ...read } },
        0.05,
      )[1];

    expect(roomOf({}).text).toBe('Up to +20 pts with the answer');
    expect(roomOf({}).tone).toBe('good');
    expect(roomOf({}).advice).toMatch(
      /^Live config: 60% on 5 runs\. With the answer: 80%\./,
    );
    expect(roomOf({ state: 'running' }).text).toBe('Measuring with the answer');
    expect(roomOf({ state: 'stopped' }).text).toBe(
      'Couldn’t measure with the answer',
    );
    expect(roomOf({ referenceState: 'gone' }).tone).toBe('unknown');
  });
});
