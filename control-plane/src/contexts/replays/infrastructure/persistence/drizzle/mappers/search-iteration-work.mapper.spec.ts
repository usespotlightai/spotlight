import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { FailureCause } from '@replays/domain/value-objects/failure-cause.vo';
import { ReflectedTask } from '@replays/domain/value-objects/reflected-task.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { SearchProposal } from '@replays/domain/value-objects/search-proposal.vo';
import { SearchReplay } from '@replays/domain/value-objects/search-replay.vo';
import {
  searchIterationWorkOf,
  type StoredSearchIterationWork,
} from '@replays/infrastructure/persistence/drizzle/mappers/search-iteration-work.mapper';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

const RUN = RunId.of('search_run_3');

const INCUMBENT = CandidateId.of('candidate_live');

const taskOf = (id: string) =>
  ReflectedTask.of({
    taskId: TaskId.of(id),
    originalRunId: RunId.of(`original_${id}`),
    replayRunId: RunId.of(`replayed_${id}`),
  });

const TASK = taskOf('task_one');

const OTHER_TASK = taskOf('task_two');

const causeOf = (task: ReflectedTask) =>
  FailureCause.of({
    task,
    cause: 'config',
    evidence: 'It shows.',
    suggestion: null,
    at: new Date('2026-10-01T09:00:00.000Z'),
  });

const PROPOSAL = SearchProposal.of({
  candidateId: CandidateId.of('candidate_one'),
  name: CandidateName.searched('one'),
  replay: SearchReplay.planned(ReplayId.of('replay_one')),
  improved: null,
  requestedBy: null,
});

const proposing: StoredSearchIterationWork = {
  kind: 'propose',
  runId: RUN,
  proposals: [PROPOSAL],
  attempts: 2,
  unwritable: 'It holds a comment.',
  incumbent: null,
  result: null,
  reflectedOn: [],
  causes: [],
};

const reflecting: StoredSearchIterationWork = {
  ...proposing,
  kind: 'reflect',
  proposals: [],
  attempts: 0,
  unwritable: null,
  incumbent: INCUMBENT,
  result: 'continued',
  reflectedOn: [TASK],
  causes: [causeOf(TASK)],
};

const refusal = (problem: string) =>
  new InconsistentStateError('search iteration', problem);

describe('searchIterationWorkOf', () => {
  it('loads each kind of iteration with the facts it holds', () => {
    expect(searchIterationWorkOf(proposing)).toEqual({
      kind: 'propose',
      runId: RUN,
      proposals: [PROPOSAL],
      attempts: 2,
      unwritable: 'It holds a comment.',
    });
    expect(
      searchIterationWorkOf({ ...proposing, kind: 'request', runId: null }),
    ).toEqual({
      kind: 'request',
      proposals: [PROPOSAL],
      attempts: 2,
      unwritable: 'It holds a comment.',
    });
    expect(searchIterationWorkOf(reflecting)).toEqual({
      kind: 'reflect',
      runId: RUN,
      looked: {
        incumbent: INCUMBENT,
        reflectedOn: [TASK],
        causes: [causeOf(TASK)],
      },
      result: 'continued',
    });
    expect(
      searchIterationWorkOf({
        ...reflecting,
        incumbent: null,
        reflectedOn: [],
        causes: [],
        result: 'did-not-run',
      }),
    ).toEqual({
      kind: 'reflect',
      runId: RUN,
      looked: null,
      result: 'did-not-run',
    });
  });

  it('refuses an agent run on a requested iteration, and none on an agent’s', () => {
    const problem = refusal(
      'has an agent run when, and only when, an agent proposes in it',
    );

    expect(() =>
      searchIterationWorkOf({ ...proposing, kind: 'request' }),
    ).toThrow(problem);
    expect(() => searchIterationWorkOf({ ...proposing, runId: null })).toThrow(
      problem,
    );
    expect(() => searchIterationWorkOf({ ...reflecting, runId: null })).toThrow(
      problem,
    );
  });

  it('refuses more proposals than attempts', () => {
    expect(() => searchIterationWorkOf({ ...proposing, attempts: 0 })).toThrow(
      refusal('holds more proposals than attempts'),
    );
  });

  it('refuses an iteration that both proposes and looks into tasks', () => {
    const problem = refusal(
      'either proposes candidates or looks into failing tasks, not both',
    );

    expect(() =>
      searchIterationWorkOf({ ...reflecting, kind: 'propose' }),
    ).toThrow(problem);
    expect(() =>
      searchIterationWorkOf({ ...proposing, result: 'continued' }),
    ).toThrow(problem);
    expect(() => searchIterationWorkOf({ ...reflecting, attempts: 1 })).toThrow(
      problem,
    );
    expect(() =>
      searchIterationWorkOf({ ...reflecting, unwritable: 'It is one line.' }),
    ).toThrow(problem);
  });

  it('refuses tasks looked into without knowing whose failures they are', () => {
    expect(() =>
      searchIterationWorkOf({ ...reflecting, incumbent: null }),
    ).toThrow(
      refusal(
        'looks into failing tasks without knowing whose failures they are',
      ),
    );
  });

  it('refuses a cause for a task it never looked into, or two for one task', () => {
    const problem = refusal(
      'has one cause for each task it looked into, and none for others',
    );

    expect(() =>
      searchIterationWorkOf({ ...reflecting, reflectedOn: [] }),
    ).toThrow(problem);
    expect(() =>
      searchIterationWorkOf({
        ...reflecting,
        reflectedOn: [TASK, OTHER_TASK],
        causes: [causeOf(TASK), causeOf(TASK)],
      }),
    ).toThrow(problem);
  });
});
