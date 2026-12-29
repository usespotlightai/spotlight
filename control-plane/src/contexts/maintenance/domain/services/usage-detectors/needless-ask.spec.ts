import {
  asksReadSince,
  answersToRead,
  needlessAskFindings,
  needlessAskSettling,
  needlessAsksOf,
} from '@maintenance/domain/services/usage-detectors/needless-ask';
import { FAILURE_MODES } from '@maintenance/domain/value-objects/failure-mode';
import type {
  AnswerReading,
  AsksRead,
  StationAsk,
} from '@maintenance/domain/value-objects/station-ask';
import {
  cpuMsOf,
  LINEAR_WITHIN_MS,
} from '@shared-kernel/domain/cpu-time.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2027-01-15T12:00:00.000Z');

const HOUR_MS = 60 * 60 * 1000;

const DAY_MS = 24 * HOUR_MS;

const STATION = {
  id: StationId.of('station_implementation'),
  name: 'Implementation',
};

// Implementation handed over to Code Review, a station further along the line.
const ONWARD = {
  kind: 'passed',
  move: { byRun: true, toPosition: 4 },
} as const;

const GO_AHEAD = 'Good, finish it; CI and the team review decide the merge.';

interface Shape {
  readonly run: string;
  readonly task: string;
  readonly hoursAgo: number;
  readonly suggestsDone?: boolean;
  readonly position?: number;
  readonly answered?: boolean;
  readonly next?: StationAsk['next'] | 'same-run-onward';
}

const askOf = (shape: Shape): StationAsk => {
  const position = shape.position ?? 8;
  const at = new Date(NOW.getTime() - shape.hoursAgo * HOUR_MS);
  const next = shape.next === undefined ? 'same-run-onward' : shape.next;

  return {
    runId: RunId.of(shape.run),
    taskId: TaskId.of(shape.task),
    position,
    askedAt: at,
    stationPosition: 3,
    suggestsDone: shape.suggestsDone ?? false,
    answer:
      shape.answered === false
        ? null
        : { position: position + 1, at: new Date(at.getTime() + HOUR_MS) },
    next:
      next === 'same-run-onward'
        ? { runId: RunId.of(shape.run), followUp: ONWARD }
        : next,
  };
};

const readingOf = (
  ask: StationAsk,
  text: string,
  corrects = false,
): AnswerReading => ({
  taskId: ask.taskId,
  position: ask.answer?.position ?? 0,
  corrects,
  text,
});

const read = (asks: readonly StationAsk[]): AsksRead => ({
  kind: 'read',
  asks,
});

// Five runs on three tasks that each asked, got a go-ahead and passed the work on themselves.
const goAheads = (hoursAgo = (index: number) => 10 + index): StationAsk[] =>
  ['task_a', 'task_b', 'task_c', 'task_a', 'task_b'].map((task, index) =>
    askOf({ run: `run_${index}`, task, hoursAgo: hoursAgo(index) }),
  );

const goAheadReadings = (asks: readonly StationAsk[]): AnswerReading[] =>
  asks.map((each) => readingOf(each, GO_AHEAD));

describe('needless asks', () => {
  // As seen live on qa-tidepool line r11-a: Implementation run c19e2a0b on task 3998c0e5 said its work was complete and approved, asked a person with --suggest done instead of handing over to Code Review, and the team answered only with a go-ahead.
  it('counts the shape of run c19e2a0b: an ask suggesting done, a go-ahead, then the same run passing the work on', () => {
    const c19e2a0b = askOf({
      run: 'c19e2a0b-d739-4e82-80e8-430b0d3a3d64',
      task: '3998c0e5-851f-4d53-86a8-21560de1741c',
      hoursAgo: 2,
      position: 8,
      suggestsDone: true,
    });

    expect(needlessAsksOf([c19e2a0b], [readingOf(c19e2a0b, GO_AHEAD)])).toEqual(
      [{ ask: c19e2a0b, answer: GO_AHEAD }],
    );
  });

  it('does not count a real question with a substantive answer, though the run then passed the work on', () => {
    const asked = askOf({ run: 'run_q', task: 'task_q', hoursAgo: 2 });

    expect(
      needlessAsksOf(
        [asked],
        [
          readingOf(
            asked,
            'Yes, add it. Every change people can see gets a CHANGELOG line.',
            true,
          ),
        ],
      ),
    ).toEqual([]);
  });

  // As seen live on qa-tidepool: answers the classification found corrected nothing, since they ask for something new, yet each gave the run work to do.
  it.each([
    'Fix the README wording, rerun the typecheck and tests without pipes, then finish it.',
    'Rebase on main and keep both CHANGELOG lines, yours and theirs.',
    "It isn't done: there's no pull request. Open it, then hand it over.",
    'Give the CSV endpoint include_loadtest too, hiding loadtest- services by default like the other reports, so the CSV matches the screen.',
    'Yes, update RUNBOOK.md and README.md for this change: the station rule about documentation does not cover what a person asks for on a task.',
    'Good, but squash the commits first.',
  ])(
    'does not count an answer that corrects nothing but gives an instruction: %s',
    (answer) => {
      const asked = askOf({ run: 'run_q', task: 'task_q', hoursAgo: 2 });

      expect(needlessAsksOf([asked], [readingOf(asked, answer)])).toEqual([]);
    },
  );

  it.each([
    GO_AHEAD,
    'Good; hand it over to Code Review.',
    'Fine as it is; pass it on and CI will judge the web tests.',
    'LGTM 👍',
    'Go ahead.',
  ])('counts a go-ahead: %s', (answer) => {
    const asked = askOf({ run: 'run_g', task: 'task_g', hoursAgo: 2 });

    expect(needlessAsksOf([asked], [readingOf(asked, answer)])).toEqual([
      { ask: asked, answer },
    ]);
  });

  it('waits for the classification of an answer before it counts the ask', () => {
    const asked = askOf({ run: 'run_q', task: 'task_q', hoursAgo: 2 });

    expect(needlessAsksOf([asked], [])).toEqual([]);
  });

  it('does not count an ask nobody answered yet, or whose next note is not the same run passing the work on', () => {
    const shapes: Shape[] = [
      { run: 'run_open', task: 'task_a', hoursAgo: 2, answered: false },
      { run: 'run_again', task: 'task_b', hoursAgo: 2, next: null },
      {
        run: 'run_asks_again',
        task: 'task_c',
        hoursAgo: 2,
        next: {
          runId: RunId.of('run_asks_again'),
          followUp: { kind: 'asked' },
        },
      },
      {
        run: 'run_back',
        task: 'task_d',
        hoursAgo: 2,
        next: {
          runId: RunId.of('run_back'),
          followUp: { kind: 'passed', move: { byRun: true, toPosition: 2 } },
        },
      },
      {
        run: 'run_other',
        task: 'task_e',
        hoursAgo: 2,
        next: { runId: RunId.of('run_later'), followUp: ONWARD },
      },
      {
        run: 'run_moved_by_person',
        task: 'task_f',
        hoursAgo: 2,
        next: {
          runId: RunId.of('run_moved_by_person'),
          followUp: { kind: 'passed', move: { byRun: false, toPosition: 4 } },
        },
      },
    ];
    const asks = shapes.map(askOf);

    expect(needlessAsksOf(asks, goAheadReadings(asks))).toEqual([]);
  });

  it('counts an ask whose run then handed the work over as done', () => {
    const done = askOf({
      run: 'run_done',
      task: 'task_a',
      hoursAgo: 2,
      next: {
        runId: RunId.of('run_done'),
        followUp: { kind: 'passed', move: null },
      },
    });

    expect(needlessAsksOf([done], goAheadReadings([done]))).toHaveLength(1);
  });

  it('counts a run once, at the last ask before it passed the work on', () => {
    const first = askOf({
      run: 'run_loop',
      task: 'task_a',
      hoursAgo: 3,
      position: 9,
      next: { runId: RunId.of('run_loop'), followUp: { kind: 'asked' } },
    });
    const last = askOf({
      run: 'run_loop',
      task: 'task_a',
      hoursAgo: 2,
      position: 11,
    });

    expect(
      needlessAsksOf([first, last], goAheadReadings([first, last])),
    ).toEqual([{ ask: last, answer: GO_AHEAD }]);
  });

  it('reads the answers right after the asks', () => {
    const asked = askOf({ run: 'run_a', task: 'task_a', hoursAgo: 2 });
    const open = askOf({
      run: 'run_b',
      task: 'task_b',
      hoursAgo: 2,
      answered: false,
    });

    expect(answersToRead(read([asked, open]))).toEqual([
      { taskId: TaskId.of('task_a'), position: 9 },
    ]);
    expect(
      answersToRead({ kind: 'cut', cap: { most: 1, of: 'asks' } }),
    ).toEqual([]);
  });

  it('flags a station whose runs ask a person to approve what they then do, five times on three tasks', () => {
    const asks = goAheads();
    const found = needlessAskFindings({
      station: STATION,
      read: read(asks),
      answers: goAheadReadings(asks),
      now: NOW,
    });

    expect(found.kind).toBe('measured');
    const [finding] = found.kind === 'measured' ? found.findings : [];
    expect(finding.key).toBe('usage:needless-ask:station_implementation');
    expect(finding.summary).toBe(
      'Implementation asks a person to approve what it then does on its own: 5 times on 3 tasks in 14 days',
    );
    expect(finding.proposal).toBe(
      'Pass the work on when it is done; ask a person only for what the run cannot find',
    );
    expect(finding.runs).toBe(5);
    expect(finding.tasks).toBe(3);
    expect(finding.examples.map((each) => each.note)).toContain(
      `A person answered “${GO_AHEAD}”, then it passed the work on`,
    );
  });

  it('flags nothing below the rule, out of the window, or on a read cut at its cap', () => {
    const findingsOf = (asks: readonly StationAsk[], at: AsksRead) =>
      needlessAskFindings({
        station: STATION,
        read: at,
        answers: goAheadReadings(asks),
        now: NOW,
      });
    const four = goAheads().slice(0, 4);
    const old = goAheads((index) => 15 * 24 + index);

    expect(findingsOf(four, read(four))).toEqual({
      kind: 'measured',
      findings: [],
    });
    expect(findingsOf(old, read(old))).toEqual({
      kind: 'measured',
      findings: [],
    });
    expect(
      findingsOf(goAheads(), { kind: 'cut', cap: { most: 1, of: 'asks' } }),
    ).toEqual({ kind: 'unmeasured' });
  });

  it('reads back to its oldest fix, and settles on the asks since the fix', () => {
    const fixingSince = new Date(NOW.getTime() - 20 * DAY_MS);
    expect(asksReadSince(NOW, [fixingSince])).toEqual(fixingSince);
    expect(asksReadSince(NOW, [])).toEqual(
      new Date(NOW.getTime() - 14 * DAY_MS),
    );

    const fewSince = goAheads().slice(0, 2);
    const progress = { runs: 0, tasks: 0, waitingFor: 'window-end' } as const;
    expect(
      needlessAskSettling({
        station: STATION,
        read: read(fewSince),
        answers: goAheadReadings(fewSince),
        progress,
        fixingSince: new Date(NOW.getTime() - 3 * DAY_MS),
        now: NOW,
      }),
    ).toEqual({
      kind: 'waiting',
      progress: { runs: 2, tasks: 2, waitingFor: 'window-end' },
    });
    expect(
      needlessAskSettling({
        station: STATION,
        read: read(fewSince),
        answers: goAheadReadings(fewSince),
        progress,
        fixingSince,
        now: NOW,
      }),
    ).toEqual({ kind: 'under' });

    const again = goAheads();
    const over = needlessAskSettling({
      station: STATION,
      read: read(again),
      answers: goAheadReadings(again),
      progress,
      fixingSince: new Date(NOW.getTime() - 3 * DAY_MS),
      now: NOW,
    });
    expect(over.kind === 'over' ? over.finding.summary : over.kind).toBe(
      'Implementation asks a person to approve what it then does on its own: 5 times on 3 tasks since the fix',
    );
  });

  it('is live-only: no replay asks a person, so only a canary on live runs proves a fix', () => {
    expect(FAILURE_MODES['needless-ask']).toEqual({
      gate: 'no',
      why: 'a replay asks no person, so only live runs show it',
    });
  });

  it('reads a long answer of punctuation quickly', () => {
    const asked = askOf({ run: 'run_q', task: 'task_q', hoursAgo: 2 });
    const answer = `a${'!'.repeat(100_000)}a`;

    expect(
      cpuMsOf(() => {
        expect(needlessAsksOf([asked], [readingOf(asked, answer)])).toEqual([]);
      }),
    ).toBeLessThan(LINEAR_WITHIN_MS);
  });
});
