import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { unbackedNotice } from '@work/domain/services/claimed-checks';
import { HandoverFor } from '@work/domain/services/handover-for';
import { Attachment } from '@work/domain/value-objects/attachment.vo';
import { PULL_REQUEST } from '@work/domain/value-objects/built-in-tools';
import { Handover } from '@work/domain/value-objects/handover.vo';
import {
  lineMapOf,
  routesOf,
  type StationSpec,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import {
  PullRequestChecks,
  type PullRequestChecksState,
} from '@work/domain/value-objects/pull-request-checks.vo';
import { ResolvedHandover } from '@work/domain/value-objects/resolved-handover.vo';
import { RunResult } from '@work/domain/value-objects/run-result.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { describe, expect, it } from 'vitest';

const station = (
  id: string,
  key: string,
  name: string,
  position: number,
  over: Partial<StationSpec> = {},
) =>
  stationOf({
    id: StationId.of(id),
    key: StationKey.of(key),
    name: StationName.of(name),
    position,
    color: '#a3a8b0',
    ...over,
  });

const LINE = lineMapOf({
  id: LineId.of('line_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  key: LineKey.of('delivery'),
  name: LineName.of('Delivery'),
  stations: [
    station('station_0', 'backlog', 'Backlog', 0, { kind: 'backlog' }),
    station('station_1', 'triage', 'Triage', 1, {
      harness: HarnessId.of('dev'),
      routes: routesOf({ stations: [StationId.of('station_2')] }),
    }),
    station('station_2', 'spec', 'Spec', 2, {
      harness: HarnessId.of('dev'),
      routes: routesOf({
        stations: [StationId.of('station_1')],
        ends: true,
      }),
    }),
    station('station_3', 'code-review', 'Code Review', 3, {
      harness: HarnessId.of('dev'),
    }),
    station('station_4', 'completed', 'Completed', 4, { kind: 'completed' }),
  ],
});

const resolved = (next?: string, note?: string, from = 'station_1') =>
  HandoverFor.resolve(Handover.of({ next, note }), LINE, StationId.of(from));

const passedTo = (handover: ResolvedHandover): StationId | null =>
  handover.kind === 'pass' ? handover.stationId : null;

const SHOT = Attachment.of({
  id: 'file_1',
  name: 'light.png',
  contentType: 'image/png',
  size: 3,
});

const attached = (next: string, from = 'station_1') =>
  HandoverFor.resolve(
    Handover.of({ next, note: 'See the screenshot.', attachments: [SHOT] }),
    LINE,
    StationId.of(from),
  ).attachments;

describe('HandoverFor.resolve, with files the run attached', () => {
  it('keeps the files on a note to a person, to a station, or that ends the line', () => {
    expect(attached('review')).toEqual([SHOT]);
    expect(attached('spec')).toEqual([SHOT]);
    expect(attached('done', 'station_2')).toEqual([SHOT]);
  });

  it('keeps the files where the run named a station it cannot pass to', () => {
    expect(attached('nowhere')).toEqual([SHOT]);
    expect(attached('backlog')).toEqual([SHOT]);
  });

  it('keeps the files where a person has to look before the task finishes', () => {
    const done = ResolvedHandover.done(TaskNoteBody.of('Done.'), null, [SHOT]);
    const closed = PullRequestUrl.of('https://github.com/acme/api/pull/61');

    expect(HandoverFor.finishing(done, [closed], []).attachments).toEqual([
      SHOT,
    ]);
  });

  it('has no files on a note the run did not write', () => {
    expect(
      HandoverFor.outcome(
        RunResult.of({
          exitCode: 1,
          failure: 'exited',
          message: null,
          stopped: false,
        }),
      ).attachments,
    ).toEqual([]);
    expect(HandoverFor.stopped().attachments).toEqual([]);
  });

  it('takes at most ten files for one handover', () => {
    expect(() =>
      Handover.of({ next: 'review', attachments: Array(11).fill(SHOT) }),
    ).toThrow('Attachment must be at most 10 files for one handover.');
  });
});

describe('HandoverFor.resolve', () => {
  it('passes the task to the station the run named by its key', () => {
    const handover = resolved('spec', 'Reproduced on restart.');

    expect(handover.kind).toBe('pass');
    expect(passedTo(handover)).toEqual(StationId.of('station_2'));
    expect(handover.body.value).toBe('Reproduced on restart.');
  });

  it('does not mind how the run cased the key', () => {
    expect(passedTo(resolved('SPEC', 'Done.'))).toEqual(
      StationId.of('station_2'),
    );
  });

  it('does not take a station’s display name for its key', () => {
    const handover = resolved('Code Review');

    expect(handover.kind).toBe('review');
    expect(handover.body.value).toContain('This line has no such station.');
  });

  it('will not pass a task to a station nothing runs at', () => {
    const handover = resolved('backlog', 'Not ready yet.');

    expect(handover.kind).toBe('review');
    expect(handover.body.value).toContain(
      'Nothing runs there to take up the task.',
    );
  });

  it('will not pass a task where work does not pass to from where it is', () => {
    const handover = resolved('code-review', 'Looks done.');

    expect(handover.kind).toBe('review');
    expect(handover.body.value).toContain('Work does not pass there');
  });

  it('asks a person when the run hands over to review', () => {
    const handover = resolved('review', 'Needs a decision on the retry cap.');

    expect(handover).toMatchObject({
      kind: 'review',
      asked: true,
      body: { value: 'Needs a decision on the retry cap.' },
    });
    expect(ResolvedHandover.suggestsClosing(handover)).toBe(false);
  });

  it('does not count a handover it could not follow as the run asking', () => {
    expect(resolved('Code Review')).toMatchObject({ asked: false });
    expect(resolved('backlog', 'Not ready yet.')).toMatchObject({
      asked: false,
    });
    expect(HandoverFor.outcome(null)).toMatchObject({ asked: false });
  });

  it('asks a person with the suggestion to close the task, where the run made one', () => {
    const handover = HandoverFor.resolve(
      Handover.of({
        next: 'review',
        note: 'The retry already exists.',
        suggest: 'done',
      }),
      LINE,
      StationId.of('station_1'),
    );

    expect(handover.kind).toBe('review');
    expect(ResolvedHandover.suggestsClosing(handover)).toBe(true);
  });

  it('ends the line where the run hands over the task as done and the line ends there', () => {
    const handover = resolved('done', 'Pull request opened.', 'station_2');

    expect(handover.kind).toBe('done');
    expect(passedTo(handover)).toBeNull();
    expect(handover.body.value).toBe('Pull request opened.');
  });

  it('asks a person where the run hands over the task as done and the line goes on', () => {
    const handover = resolved('done', 'Pull request opened.');

    expect(handover.kind).toBe('review');
    expect(handover.body.value).toContain('is not at the end of its line');
    expect(ResolvedHandover.suggestsClosing(handover)).toBe(false);
  });

  it('shows the run’s note behind the reason where it cannot go where the run said', () => {
    for (const [next, because] of [
      ['done', 'The task is not at the end of its line.'],
      ['deployment', 'This line has no such station.'],
      ['backlog', 'Nothing runs there to take up the task.'],
      ['triage', 'The task is already there.'],
      ['code-review', 'Work does not pass there from the task’s station.'],
    ] as const) {
      const noted = resolved(next, 'The cap is 3.');

      expect(noted.body.value).toContain(
        `${because}\n\nThe run's note:\n\nThe cap is 3.`,
      );
      expect(noted.account?.value).toBe('The cap is 3.');
      expect(resolved(next).body.value).not.toContain('note:');
    }
  });

  it('says why Spotlight asks where it cannot follow the run, and nothing where the run asks itself', () => {
    for (const next of ['done', 'deployment', 'backlog', 'triage']) {
      expect(ResolvedHandover.raisedFor(resolved(next, 'The cap is 3.'))).toBe(
        'not-followed',
      );
    }

    expect(ResolvedHandover.raisedFor(resolved('review', 'Which?'))).toBeNull();
    expect(ResolvedHandover.raisedFor(resolved('spec', 'Go.'))).toBeNull();
  });

  it('asks a person when the run names nowhere at all', () => {
    expect(resolved(undefined, 'Not sure.').kind).toBe('review');
  });

  it('asks a person when the run names a station off this line', () => {
    const handover = resolved('deployment', 'Ship it.');

    expect(handover.kind).toBe('review');
    expect(handover.body.value).toContain('This line has no such station.');
  });

  it('asks a person where the task is on no line', () => {
    const handover = HandoverFor.resolve(
      Handover.of({ next: 'spec' }),
      null,
      StationId.of('station_1'),
    );

    expect(handover.kind).toBe('review');
  });

  it('writes a body of its own where the run left the note empty', () => {
    expect(resolved('spec').body.value).toBe('Passed on to Spec.');
    expect(resolved('review').body.value).toContain('someone to look');
    expect(resolved('done', undefined, 'station_2').body.value).toBe(
      'The work is done.',
    );
  });
});

describe('HandoverFor.resolve, at the station it is at', () => {
  it('asks a person instead of starting the same work again', () => {
    const handover = resolved('triage', 'more of the same');

    expect(passedTo(handover)).toBeNull();
    expect(handover.body.value).toContain('is already there');
  });

  it('still passes a task on to a different station', () => {
    expect(passedTo(resolved('spec', 'needs a spec'))?.value).toBe('station_2');
  });
});

describe('HandoverFor.after', () => {
  const handover = Handover.of({ next: 'spec' });
  const currentStation = StationId.of('station_1');

  it('hands a stopped run back to a person, whatever it handed over', () => {
    expect(
      HandoverFor.after({
        outcome: RunResult.of({
          exitCode: 0,
          failure: null,
          message: null,
          stopped: true,
        }),
        handover,
        line: LINE,
        currentStation,
      }),
    ).toEqual(HandoverFor.stopped());
  });

  const stoppedAfter = (next: string, note: string, from: string) =>
    HandoverFor.after({
      outcome: RunResult.of({
        exitCode: 0,
        failure: null,
        message: null,
        stopped: false,
      }),
      handover: Handover.of({ next, note, attachments: [SHOT] }),
      line: LINE,
      currentStation: StationId.of(from),
      unbacked: [{ claim: 'tests', why: 'not-run' }],
      stopRequested: true,
    });

  it('keeps the task at its station when a person stopped the run that passes it on, and says how to go on', () => {
    const handover = stoppedAfter('spec', 'Reproduced.', 'station_1');

    expect(handover).toMatchObject({
      kind: 'review',
      asked: false,
      suggestsClosing: false,
      account: { value: 'Reproduced.' },
      attachments: [SHOT],
    });
    expect(handover.body.value).toBe(
      `The run handed over the task to Spec. A person stopped the run, so the task did not move on. Move the task to Spec, or answer it to have the station continue.\n\nThe run's note:\n\nReproduced.\n\n${handover.notice}`,
    );
  });

  it('does not finish a task whose run a person stopped, and suggests closing it', () => {
    const handover = HandoverFor.finishing(
      stoppedAfter('done', '', 'station_2'),
      [],
      [],
    );

    expect(handover).toMatchObject({
      kind: 'review',
      asked: false,
      suggestsClosing: true,
      account: null,
    });
    expect(handover.body.value).toBe(
      `The run handed over the task as done. A person stopped the run, so the task did not finish. Close the task if nothing is left to do, or answer it to have the station continue.\n\n${handover.notice}`,
    );
  });

  it('says first what keeps a done task open, and that a person stopped its run only where nothing does', () => {
    const done = stoppedAfter('done', 'Built.', 'station_2');
    const url = PullRequestUrl.of('https://github.com/acme/api/pull/1');
    const failing = PullRequestChecks.of({
      pullRequest: url,
      state: 'failing',
    });
    const none = HandoverFor.unopened(done, {
      station: station('station_9', 'build', 'Build', 1, {
        tools: [PULL_REQUEST],
      }),
      pullRequests: [],
      drivenByAPerson: false,
    });

    for (const [kept, because] of [
      [none, 'without opening a pull request'],
      [HandoverFor.finishing(done, [url], []), 'was closed without merging'],
      [HandoverFor.finishing(done, [], [failing]), 'Checks fail'],
      [HandoverFor.finishing(done, [], [], [url]), 'could not read the checks'],
    ] as const) {
      expect(kept).toMatchObject({ kind: 'review', stopped: true });
      expect(kept.body.value).toContain(because);
      expect(kept.body.value).not.toContain('A person stopped the run');
    }
  });

  it('knows of each hand-over whether a person stopped its run', () => {
    expect(stoppedAfter('spec', '', 'station_1').stopped).toBe(true);
    expect(stoppedAfter('review', 'Which one?', 'station_1').stopped).toBe(
      true,
    );
    expect(HandoverFor.stopped().stopped).toBe(true);
    expect(HandoverFor.outcome(null).stopped ?? false).toBe(false);
  });

  it('follows the handover of a run that did not fail', () => {
    expect(
      HandoverFor.after({
        outcome: RunResult.of({
          exitCode: 0,
          failure: null,
          message: null,
          stopped: false,
        }),
        handover,
        line: LINE,
        currentStation,
      }).kind,
    ).toBe('pass');
  });

  it('adds what the run’s commands do not back under its note, for a person and the next station alike (R8-23)', () => {
    const ran = RunResult.of({
      exitCode: 0,
      failure: null,
      message: null,
      stopped: false,
    });
    const unbacked = [{ claim: 'tests', why: 'not-run' } as const];
    const after = (given: Handover) =>
      HandoverFor.after({
        outcome: ran,
        handover: given,
        line: LINE,
        currentStation,
        unbacked,
      });
    const notice = `\n\n${unbackedNotice(unbacked)}`;
    const passed = after(Handover.of({ next: 'spec', note: 'Tests pass.' }));
    const asked = after(Handover.of({ next: 'review', note: 'Tests pass.' }));

    expect(passed.kind).toBe('pass');
    expect(passed.body.value).toBe(`Tests pass.${notice}`);
    expect(passed.account?.value).toBe(`Tests pass.${notice}`);
    expect(asked.kind).toBe('review');
    expect(asked.body.value).toBe(`Tests pass.${notice}`);
    expect(asked.account?.value).toBe('Tests pass.');
    // The notice is kept as its own fact, so a reviewer's own words are read apart from it (R11-P3-59).
    expect(passed.notice).toBe(unbackedNotice(unbacked));
    expect(asked.notice).toBe(unbackedNotice(unbacked));
    expect(
      HandoverFor.after({
        outcome: RunResult.of({
          exitCode: 1,
          failure: 'exited',
          message: null,
          stopped: false,
        }),
        handover: Handover.of({ next: 'spec', note: 'Tests pass.' }),
        line: LINE,
        currentStation,
        unbacked,
      }).body.value,
    ).not.toContain('Spotlight could not confirm');
  });

  it('reads the outcome of a run that failed or handed over nothing', () => {
    const failed = RunResult.of({
      exitCode: 1,
      failure: 'exited',
      message: null,
      stopped: false,
    });
    const silent = RunResult.of({
      exitCode: 0,
      failure: null,
      message: null,
      stopped: false,
    });

    expect(
      HandoverFor.after({
        outcome: failed,
        handover,
        line: LINE,
        currentStation,
      }),
    ).toEqual(HandoverFor.outcome(failed));
    expect(
      HandoverFor.after({
        outcome: silent,
        handover: null,
        line: LINE,
        currentStation,
      }),
    ).toEqual(HandoverFor.outcome(silent));
  });

  it('says what a run that names no next step waits for, then gives its last words', () => {
    const silent = RunResult.of({
      exitCode: 0,
      failure: null,
      message: null,
      stopped: false,
    });
    const resolved = HandoverFor.after({
      outcome: silent,
      handover: null,
      line: LINE,
      currentStation,
      lastWords: 'Here is a draft you can use.',
    });

    expect(resolved.kind).toBe('review');
    expect(resolved.body.value).toBe(
      'The run finished without saying where the task should go next.\n\nHere is a draft you can use.',
    );
    expect(resolved.account?.value).toBe('Here is a draft you can use.');
    expect(ResolvedHandover.raisedFor(resolved)).toBe('no-hand-over');
  });

  it('says the run named no next step when it left no words either', () => {
    expect(
      HandoverFor.outcome(
        RunResult.of({
          exitCode: 0,
          failure: null,
          message: null,
          stopped: false,
        }),
        '  ',
      ).body.value,
    ).toBe('The run finished without saying where the task should go next.');
  });
});

describe('HandoverFor, for a run Spotlight refused to start', () => {
  const refused = (message: string | null) =>
    RunResult.of({ exitCode: -1, failure: 'refused', message, stopped: false });
  const after = (message: string | null, line: typeof LINE | null = LINE) =>
    HandoverFor.after({
      outcome: refused(message),
      handover: null,
      line,
      currentStation: StationId.of('station_1'),
    });
  const WHY =
    'The Delivery line has no repository yet. Add one in your team’s Terraform.';

  it('says in plain words that the station did not start, why, and that an answer starts it again', () => {
    const handover = after(WHY);

    expect(handover.kind).toBe('review');
    expect(handover.body.value).toBe(
      `Triage didn’t start. ${WHY} Then answer the task to start it again.`,
    );
    expect(handover.body.value).not.toContain('The run failed');
  });

  it('gives as the run’s account, which a deferred move quotes, only what happened and why', () => {
    expect(after(WHY).account?.value).toBe(`Triage didn’t start. ${WHY}`);
  });

  it('still says that an answer starts it again where it has no reason', () => {
    const handover = after(null);

    expect(handover.body.value).toBe(
      'Triage didn’t start. Answer the task to start it again.',
    );
    expect(handover.account?.value).toBe('Triage didn’t start.');
  });

  it('speaks of the run where it cannot name the station', () => {
    expect(after('Secret A has no value yet.', null).body.value).toBe(
      'The run didn’t start. Secret A has no value yet. Then answer the task to start it again.',
    );
  });

  it('keeps the refusal as the task’s failure, for those who read its code', () => {
    const handover = after(WHY);

    expect(handover.kind === 'review' && handover.failure?.code).toBe(
      'refused',
    );
  });
});

describe('HandoverFor.finishing, with the checks on the head of each pull request', () => {
  const API = PullRequestUrl.of('https://github.com/acme/api/pull/61');
  const WEB = PullRequestUrl.of('https://github.com/acme/web/pull/9');
  const DONE = ResolvedHandover.done(
    TaskNoteBody.of('Reviewed. Merges cleanly.'),
    TaskNoteBody.of('Reviewed. Merges cleanly.'),
  );
  const checks = (
    pullRequest: PullRequestUrl,
    state: PullRequestChecksState,
    failed: readonly string[] = [],
  ) => PullRequestChecks.of({ pullRequest, state, failed });

  it('lets a task finish while its checks pass, run or report nothing', () => {
    for (const state of ['passing', 'pending', 'cancelled', 'none'] as const) {
      expect(HandoverFor.finishing(DONE, [], [checks(API, state)])).toBe(DONE);
    }
  });

  it('puts to a person a done hand-over while checks fail on the head, names them, and keeps the run’s own words', () => {
    const handover = HandoverFor.finishing(
      DONE,
      [],
      [checks(API, 'failing', ['api / test', 'api / lint'])],
    );

    expect(handover.kind).toBe('review');
    expect(handover.body.value).toBe(
      "The run handed over the task as done. Checks fail on the head of its pull request https://github.com/acme/api/pull/61 (api / test, api / lint), so the task did not finish. If the failure is outside the change, for example a flaky test, re-run the checks. Otherwise answer the task to have the station fix it.\n\nThe run's note:\n\nReviewed. Merges cleanly.",
    );
    expect(handover.account?.value).toBe('Reviewed. Merges cleanly.');
  });

  it('ends with what Spotlight could not confirm of the note, whatever keeps the task open, and keeps it as its own fact', () => {
    const notice = unbackedNotice([{ claim: 'tests', why: 'not-run' }]);
    const noted = ResolvedHandover.withNotice(
      ResolvedHandover.done(
        TaskNoteBody.of('Tests pass.'),
        TaskNoteBody.of('Tests pass.'),
      ),
      notice,
    );

    for (const handover of [
      HandoverFor.finishing(noted, [WEB], []),
      HandoverFor.finishing(noted, [], [checks(API, 'failing')]),
      HandoverFor.finishing(noted, [], [], [WEB]),
    ]) {
      expect(handover.kind).toBe('review');
      expect(
        handover.body.value.endsWith(
          `\n\nThe run's note:\n\nTests pass.\n\n${notice}`,
        ),
      ).toBe(true);
      expect(handover.notice).toBe(notice);
      expect(handover.account?.value).toBe('Tests pass.');
    }
  });

  it('gives the reason alone where the run wrote no note', () => {
    expect(
      HandoverFor.finishing(
        ResolvedHandover.done(TaskNoteBody.of('The work is done.')),
        [WEB],
        [],
      ).body.value,
    ).not.toContain('note:');
  });

  it('names only the pull requests whose checks fail', () => {
    const handover = HandoverFor.finishing(
      DONE,
      [],
      [
        checks(API, 'failing', ['api / test']),
        checks(WEB, 'passing'),
        checks(
          PullRequestUrl.of('https://github.com/acme/docs/pull/3'),
          'failing',
        ),
      ],
    );

    expect(handover.body.value).toContain(
      'Checks fail on the heads of its pull requests https://github.com/acme/api/pull/61 (api / test), https://github.com/acme/docs/pull/3, so',
    );
    expect(handover.body.value).not.toContain(WEB.value);
  });

  it('puts to a person a done hand-over whose checks could not be read, with a button to close it', () => {
    const handover = HandoverFor.finishing(
      DONE,
      [],
      [checks(API, 'passing')],
      [WEB],
    );

    expect(handover.kind).toBe('review');
    expect(handover.body.value).toBe(
      "The run handed over the task as done. Spotlight could not read the checks on the head of its pull request https://github.com/acme/web/pull/9, so the task did not finish. Look at the checks on GitHub: if they pass, close the task; otherwise answer it to have the station fix them.\n\nThe run's note:\n\nReviewed. Merges cleanly.",
    );
    expect(ResolvedHandover.suggestsClosing(handover)).toBe(true);
    expect(handover.account?.value).toBe('Reviewed. Merges cleanly.');
  });

  it('names failing checks first where others could not be read', () => {
    expect(
      HandoverFor.finishing(
        DONE,
        [],
        [checks(API, 'failing', ['api / test'])],
        [WEB],
      ).body.value,
    ).toContain('Checks fail on the head of its pull request');
  });

  it('says which of them Spotlight asks about', () => {
    const reasons = [
      HandoverFor.finishing(DONE, [WEB], [checks(API, 'failing')]),
      HandoverFor.finishing(DONE, [], [checks(API, 'failing')], [WEB]),
      HandoverFor.finishing(DONE, [], [], [WEB]),
      HandoverFor.finishing(DONE, [], [checks(API, 'passing')]),
      HandoverFor.finishing(ResolvedHandover.stoppedByAPerson(DONE), [], []),
    ].map((each) => ResolvedHandover.raisedFor(each));

    expect(reasons).toEqual([
      'closed-pull-request',
      'failing-checks',
      'unread-checks',
      null,
      null,
    ]);
  });

  it('leaves alone a hand-over that does not finish the task', () => {
    const pass = ResolvedHandover.pass(
      StationId.of('station_2'),
      TaskNoteBody.of('Passed on.'),
    );

    expect(
      HandoverFor.finishing(pass, [], [checks(API, 'failing', ['api / test'])]),
    ).toBe(pass);
  });

  it('says first that a pull request was closed without merging', () => {
    expect(
      HandoverFor.finishing(DONE, [WEB], [checks(API, 'failing')]).body.value,
    ).toContain('was closed without merging');
  });
});

describe('HandoverFor.unopened', () => {
  const PR = PullRequestUrl.of('https://github.com/acme/api/pull/61');
  const DONE = ResolvedHandover.done(
    TaskNoteBody.of('The change is sound.'),
    TaskNoteBody.of('The change is sound.'),
  );
  const review = (tools: readonly Tool[]) =>
    stationOf({
      id: StationId.of('station_review'),
      key: StationKey.of('code-review'),
      name: StationName.of('Code Review'),
      position: 4,
      tools,
    });
  const opening = review([Tool.of('pull-request')]);
  const at = (
    station: ReturnType<typeof review> | null,
    pullRequests: readonly PullRequestUrl[] = [],
    drivenByAPerson = false,
  ) => ({ station, pullRequests, drivenByAPerson });

  it('puts to a person a done hand-over from a station that opens pull requests, where the task has none', () => {
    const handover = HandoverFor.unopened(DONE, at(opening));

    expect(handover.kind).toBe('review');
    expect(ResolvedHandover.suggestsClosing(handover)).toBe(true);
    expect(handover.account?.value).toBe('The change is sound.');
    expect(ResolvedHandover.raisedFor(handover)).toBe('no-pull-request');
    expect(handover.body.value).toBe(
      "The run handed over the task as done without opening a pull request, so the task did not finish. Answer the task to have Code Review open one, or close it if nothing needs to land.\n\nThe run's note:\n\nThe change is sound.",
    );
  });

  it('lets the task finish where it has a pull request, or the station opens none', () => {
    expect(HandoverFor.unopened(DONE, at(opening, [PR]))).toBe(DONE);
    expect(HandoverFor.unopened(DONE, at(review([Tool.of('checks')])))).toBe(
      DONE,
    );
    expect(HandoverFor.unopened(DONE, at(null))).toBe(DONE);
  });

  it('lets a person who drives the run finish the task without one', () => {
    expect(HandoverFor.unopened(DONE, at(opening, [], true))).toBe(DONE);
  });

  it('leaves a hand-over that is not done as it is', () => {
    const asked = ResolvedHandover.review(TaskNoteBody.of('Which bucket?'));

    expect(HandoverFor.unopened(asked, at(opening))).toBe(asked);
  });
});

describe('HandoverFor, for a run GitHub kept refusing to fetch for', () => {
  const handover = HandoverFor.outcome(
    RunResult.of({
      exitCode: -1,
      failure: 'unfetched',
      message: 'Git could not fetch the repository in 4 tries.',
      stopped: false,
    }),
  );

  it('tells the team in one sentence how to try again, not git’s own words (R11-P3-1)', () => {
    expect(handover.body.value).toBe(
      'Git kept failing to fetch the repository; answer the task to try again.',
    );
  });

  it('keeps the failure for those who read its code', () => {
    expect(handover.kind === 'review' && handover.failure?.code).toBe(
      'unfetched',
    );
  });
});

describe('HandoverFor.outcome of a run that could not fetch because GitHub sent Spotlight no answer', () => {
  it('says Spotlight, not the repository, was cut off (R11-P1-94)', () => {
    const handover = HandoverFor.outcome(
      RunResult.of({
        exitCode: -1,
        failure: 'unfetched',
        message: 'Spotlight could not reach GitHub in 4 tries.',
        githubUnanswered: true,
        stopped: false,
      }),
    );

    expect(handover.body.value).toBe(
      'Spotlight could not reach GitHub; answer the task to try again.',
    );
  });

  it('goes by what runs said, not by the words of the run’s message', () => {
    const handover = HandoverFor.outcome(
      RunResult.of({
        exitCode: -1,
        failure: 'unfetched',
        message: 'Spotlight could not reach GitHub in 4 tries.',
        githubUnanswered: false,
        stopped: false,
      }),
    );

    expect(handover.body.value).toBe(
      'Git kept failing to fetch the repository; answer the task to try again.',
    );
  });
});

describe('HandoverFor.outcome of a run the usage limit kept stopping', () => {
  const handover = HandoverFor.outcome(
    RunResult.of({
      exitCode: 1,
      failure: 'usage-limited',
      message:
        "Internal error: You've hit your 5-hour limit · resets 2:20pm (UTC)",
      stopped: false,
    }),
  );

  it('says in one sentence how to try again, not the harness’s own words (R11-P3-4)', () => {
    expect(handover.body.value).toBe(
      'The usage limit kept stopping the run; answer the task to try again.',
    );
    expect(handover.kind === 'review' && handover.failure?.code).toBe(
      'usage-limited',
    );
  });
});

describe('HandoverFor.outcome of a run whose credential the model provider rejected', () => {
  const handover = HandoverFor.outcome(
    RunResult.of({
      exitCode: 1,
      failure: 'credential-rejected',
      message:
        'Authentication required: Failed to authenticate. API Error: 401 Invalid bearer token',
      stopped: false,
    }),
  );

  it('says in one sentence what to fix, not the harness’s own words (R11-P3-14)', () => {
    expect(handover.body.value).toBe(
      'The model provider rejected the runner’s credential; fix it, then answer the task to try again.',
    );
    expect(handover.kind === 'review' && handover.failure?.code).toBe(
      'credential-rejected',
    );
  });
});

describe('HandoverFor.outcome of a run whose operator took away the permission to use secrets', () => {
  it('says so in one sentence, not as a rejected credential', () => {
    const handover = HandoverFor.outcome(
      RunResult.of({
        exitCode: 1,
        failure: 'secrets-not-allowed',
        message: 'Failed to authenticate. API Error: 403',
        stopped: false,
      }),
    );

    expect(handover.body.value).toBe(
      'The operator of this deployment stopped letting the platform pool use secrets while the run was going on; answer the task to try again.',
    );
    expect(handover.kind === 'review' && handover.failure?.code).toBe(
      'secrets-not-allowed',
    );
  });
});
