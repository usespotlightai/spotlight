import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import {
  TaskNote,
  type TaskNoteKind,
} from '@work/domain/entities/task-note.entity';
import {
  BEFORE_ITS_WORK,
  type TrialFacts,
  type TrialRepositories,
  trialBlockOf,
  replyToFirstAskOf,
  trialReachOf,
  trialStandingOnLineOf,
  wentOnAfterAsking,
  wentOnAfterAskingIn,
} from '@work/domain/services/trialability';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { describe, expect, it } from 'vitest';

const RUN = RunId.of('run_1');
const OTHER = RunId.of('run_2');
const AT = new Date('2026-12-07T00:00:00.000Z');

const noteOf = (position: number, kind: TaskNoteKind, voice: Voice): TaskNote =>
  TaskNote.of({
    position: NotePosition.of(position),
    station: StationName.of('Review'),
    stationId: StationId.of('station_1'),
    body: TaskNoteBody.of('A note.'),
    at: AT,
    voice,
    kind,
  });

describe('wentOnAfterAsking', () => {
  it('finds a run that wrote again after its ask', () => {
    expect(wentOnAfterAsking(['asked', 'passed'])).toBe(true);
    expect(wentOnAfterAsking(['message', 'asked', 'asked'])).toBe(true);
  });

  it('keeps a run whose ask was its last note, or that never asked', () => {
    expect(wentOnAfterAsking(['asked'])).toBe(false);
    expect(wentOnAfterAsking(['message', 'asked'])).toBe(false);
    expect(wentOnAfterAsking(['passed'])).toBe(false);
    expect(wentOnAfterAsking([])).toBe(false);
  });
});

describe('wentOnAfterAskingIn', () => {
  it('reads only the notes of the run, in order', () => {
    const handedToAPerson = [
      noteOf(0, 'asked', Voice.station(RUN)),
      noteOf(1, 'passed', Voice.station(null)),
      noteOf(2, 'passed', Voice.station(OTHER)),
    ];

    expect(wentOnAfterAskingIn(handedToAPerson, RUN)).toBe(false);
    expect(
      wentOnAfterAskingIn(
        [...handedToAPerson, noteOf(3, 'passed', Voice.station(RUN))],
        RUN,
      ),
    ).toBe(true);
  });
});

const FACTS: TrialFacts = {
  inWorkspace: true,
  taskId: TaskId.of('task_1'),
  stationId: StationId.of('station_1'),
  ended: true,
  startedFrom: true,
  archive: 'none',
  briefed: true,
  taskExists: true,
  wentOnAfterAsking: false,
};

const WENT_ON: TrialFacts = { ...FACTS, wentOnAfterAsking: true };

describe('trialBlockOf', () => {
  it('refuses a run that went on with a person’s answer', () => {
    expect(trialBlockOf(WENT_ON)?.reason).toBe('asked-a-person');
  });

  it('reaches only up to a run’s first ask when asked to and a person replied to that ask (R10-18)', () => {
    const asked = {
      position: 0,
      kind: 'asked',
      ofTheRun: true,
      byAPerson: false,
    } as const;
    const reply = {
      position: 1,
      kind: 'message',
      ofTheRun: false,
      byAPerson: true,
    } as const;

    expect(trialReachOf(true, [asked, reply])).toBe('up-to-its-ask');
    expect(trialReachOf(true, [asked])).toBe('whole-run');
    expect(trialReachOf(false, [asked, reply])).toBe('whole-run');
  });

  it('lets a trial replay that run up to its first ask (R10-18)', () => {
    expect(trialBlockOf(WENT_ON, 'up-to-its-ask')).toBeNull();
    expect(
      trialBlockOf({ ...WENT_ON, ended: false }, 'up-to-its-ask')?.reason,
    ).toBe('still-running');
  });
});

describe('trialStandingOnLineOf', () => {
  const api = Repository.of('acme/api');
  const onLine = (checkedOut: Repository | null): TrialRepositories => ({
    checkouts: [{ checkedOutAt: 'api', repository: checkedOut }],
    reviewing: null,
    line: partial<LineMap>({
      repositories: partial<LineMap['repositories']>({ all: [api] }),
    }),
  });

  const replied = [
    { position: 0, kind: 'asked', ofTheRun: true, byAPerson: false },
    { position: 1, kind: 'message', ofTheRun: false, byAPerson: true },
    { position: 2, kind: 'passed', ofTheRun: true, byAPerson: false },
  ] as const;
  const unanswered = [replied[0], replied[2]];

  it.each([
    ['a run that never asked', FACTS, api, replied, null, false],
    [
      'a run that went on after a reply to its ask',
      WENT_ON,
      api,
      replied,
      'asked-a-person',
      true,
    ],
    [
      'a run that went on after asking, with no reply to its ask',
      WENT_ON,
      api,
      unanswered,
      'asked-a-person',
      false,
    ],
    [
      'a run that went on after asking, on a repository the line lost',
      WENT_ON,
      null,
      replied,
      'repository-gone',
      false,
    ],
    [
      'a run still running',
      { ...WENT_ON, ended: false },
      api,
      replied,
      'still-running',
      false,
    ],
  ] as const)(
    'reads %s',
    (_, facts, checkedOut, notes, reason, sentBackOnly) => {
      const standing = trialStandingOnLineOf(facts, onLine(checkedOut), notes);

      expect(standing.block?.reason ?? null).toBe(reason);
      expect(standing.sentBackOnly).toBe(sentBackOnly);
    },
  );
});

describe('replyToFirstAskOf', () => {
  const ofTheRun = (position: number, kind: TaskNoteKind) => ({
    position,
    kind,
    ofTheRun: true,
    byAPerson: false,
  });
  const reply = (position: number) => ({
    position,
    kind: 'answered' as const,
    ofTheRun: false,
    byAPerson: true,
  });

  it('finds the person’s reply between the run’s first ask and its next note', () => {
    expect(
      replyToFirstAskOf([ofTheRun(0, 'asked'), reply(1), ofTheRun(2, 'asked')]),
    ).toBe(1);
  });

  it('finds none when the reply came only after the run went on, or the run never asked', () => {
    expect(
      replyToFirstAskOf([
        ofTheRun(0, 'asked'),
        ofTheRun(1, 'passed'),
        reply(2),
        ofTheRun(3, 'asked'),
      ]),
    ).toBeNull();
    expect(replyToFirstAskOf([reply(0), ofTheRun(1, 'passed')])).toBeNull();
  });

  it('gives a went-on run’s standing the reply to its first ask', () => {
    expect(
      trialStandingOnLineOf(WENT_ON, null, [
        ofTheRun(0, 'asked'),
        reply(1),
        ofTheRun(2, 'asked'),
      ]).replyToFirstAsk,
    ).toBe(1);
  });
});

describe('BEFORE_ITS_WORK', () => {
  it('leaves a run out of the runs of its station when its key was rejected or its operator took away the permission to use secrets, and keeps one that failed in its work', () => {
    expect(BEFORE_ITS_WORK).toEqual(
      expect.arrayContaining(['credential-rejected', 'secrets-not-allowed']),
    );
    expect(BEFORE_ITS_WORK).not.toContain('exited');
  });
});
