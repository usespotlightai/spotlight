import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { Anchor } from '@work/domain/value-objects/anchor.vo';
import { HandoverOption } from '@work/domain/value-objects/handover-option.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { describe, expect, it } from 'vitest';

describe('TaskNoteBody.receivedHappening', () => {
  it('keeps the place and the body of the anchor, and nothing generic over it', () => {
    const anchor = Anchor.of({
      body: 'can you please create a separate migration image?',
      path: 'apps/server/Dockerfile',
      from: 9,
    });

    expect(
      TaskNoteBody.receivedHappening(
        'The pull request was commented on.',
        anchor,
      ).value,
    ).toBe(
      [
        'apps/server/Dockerfile:9',
        'can you please create a separate migration image?',
      ].join('\n'),
    );
  });

  it('says what happened where it has no anchor', () => {
    expect(
      TaskNoteBody.receivedHappening('The pull request was merged.', null)
        .value,
    ).toBe('The pull request was merged.');
  });

  it("is a person's words alone where they pointed at no place", () => {
    const anchor = Anchor.of({ body: 'Ship it.' });

    expect(
      TaskNoteBody.receivedHappening(
        'The pull request was commented on.',
        anchor,
      ).value,
    ).toBe('Ship it.');
  });
});

describe('TaskNoteBody.deferredMove', () => {
  it('says a run worked on the task, where it moves once the run ends, and then what arrived', () => {
    expect(
      TaskNoteBody.deferredMove(
        StationName.of('Implementation'),
        TaskNoteBody.of('The checks failed on the pull request.'),
      ).value,
    ).toBe(
      [
        'This arrived while a run was in progress on the task. If the run does not pass the task on, the task moves to Implementation when the run ends.',
        '',
        'The checks failed on the pull request.',
      ].join('\n'),
    );
  });

  it('says that an open pull request keeps the task there where the move lapses with one', () => {
    expect(
      TaskNoteBody.deferredMove(
        StationName.of('Backlog'),
        TaskNoteBody.of('The pull request was closed without being merged.'),
        true,
      ).value,
    ).toBe(
      [
        'This arrived while a run was in progress on the task. If the run does not pass the task on and the task has no open pull request when the run ends, the task moves to Backlog.',
        '',
        'The pull request was closed without being merged.',
      ].join('\n'),
    );
  });
});

describe('TaskNoteBody.movesOnResume', () => {
  const ARRIVED = TaskNoteBody.of(
    'The pull request was closed without being merged.',
  );
  const BACKLOG = StationName.of('Backlog');

  it('says where the task moves when the line resumes', () => {
    expect(TaskNoteBody.movesOnResume(BACKLOG, ARRIVED).value).toBe(
      'This arrived while the task was on hold. The task moves to Backlog when the line resumes, unless a later event asks for another move.\n\nThe pull request was closed without being merged.',
    );
  });

  it('says that an open pull request keeps the task there where the move lapses with one', () => {
    expect(TaskNoteBody.movesOnResume(BACKLOG, ARRIVED, true).value).toBe(
      'This arrived while the task was on hold. The task moves to Backlog when the line resumes if it has no open pull request then, unless a later event asks for another move.\n\nThe pull request was closed without being merged.',
    );
  });
});

describe('TaskNoteBody.resumed', () => {
  const resumed = (into: { name: StationName; completed: boolean } | null) =>
    TaskNoteBody.resumed({
      at: StationName.of('Build'),
      into,
      held: null,
      changes: [],
      summary: null,
    }).value;

  it('ends the rules for the person’s turns wherever the task goes on', () => {
    expect(resumed(null)).toContain(
      "The rules for people's turns no longer apply.",
    );
    expect(
      resumed({ name: StationName.of('Review'), completed: false }),
    ).toContain("The rules for people's turns no longer apply.");
  });
});

describe('TaskNoteBody.putOnHold', () => {
  it('tells the agent which handover words resume the line, and what each one does', () => {
    const body = TaskNoteBody.putOnHold(StationName.of('Build'), [
      HandoverOption.station(StationKey.of('build'), StationName.of('Build')),
      HandoverOption.station(StationKey.of('deploy'), StationName.of('Deploy')),
      HandoverOption.done(),
    ]).value;

    expect(body).toContain('A person put the task on hold at Build.');
    expect(body).toContain('`"build"`: Build continues the work.');
    expect(body).toContain('`"deploy"`: the task moves on to Deploy.');
    expect(body).toContain(
      '`"done"`: the task is finished. Use it only when they say the task is finished.',
    );
    expect(body).toContain(
      'In all other cases, do not run `spotlight handover`.',
    );
  });
});
