// Which run a correction counts for when stations and lines are deleted before or after it is said: the one that did the work, or none.
//
//   spec runs, then build; a person says what is wrong                           // → build's run
//   the same, but the build station is deleted before they say it                // → still build's run
//   the task came from another line, which is deleted before they say it         // → none, kept with why; never another run
//   the build station is deleted after they said it, and it is attributed again  // → still build's run
import type { CorrectionsWithoutRunPort } from '@maintenance/application/ports/corrections-without-run.port';
import type {
  LinesPort,
  MaintainedLine,
} from '@maintenance/application/ports/lines.port';
import type {
  PeoplePort,
  TeamViewer,
} from '@maintenance/application/ports/people.port';
import type { WorkPort } from '@maintenance/application/ports/work.port';
import { AttributeCorrections } from '@maintenance/application/services/attribute-corrections.service';
import { RecordCorrections } from '@maintenance/application/services/record-corrections.service';
import { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import type { TaskGroupingRepository } from '@maintenance/domain/repositories/task-grouping.repository';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { CorrectionPlace } from '@maintenance/domain/value-objects/correction-place.vo';
import type {
  RunFacts,
  RunFactsPort,
} from '@runs/application/ports/run-facts.port';
import type { RunJournalReadingsPort } from '@runs/application/ports/run-journal-readings.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { entriesApart } from '@shared-kernel/application/services/entries-apart.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import type { RunJournalReaderPort } from '@work/application/ports/run-journal-reader.port';
import type { StoredLinesPort } from '@work/application/ports/stored-lines.port';
import type {
  AgentRun,
  TaskHistoryPort,
} from '@work/application/ports/task-history.port';
import { TaskRunOutputs } from '@work/application/services/task-run-outputs.service';

import { noting, saying, seen, sequences } from './histories';

// ---- The runs of a task, what is said, and what is deleted ----

// Spec and build are stations of the line the task is on. It came from another line, where it ran too.
const STATIONS = ['spec', 'build', 'another line'] as const;

type Station = (typeof STATIONS)[number];

interface Ran {
  readonly at: Station;
  readonly commits: boolean;
}

const RAN: readonly Ran[] = STATIONS.flatMap((at) =>
  [true, false].map((commits) => ({ at, commits })),
);

const SAID = [
  'a message',
  'a review on GitHub',
  // As before reviews went to the run that wrote the code.
  'a review kept with the run it was said during',
] as const;

const STEPS = [
  'it is said',
  'the build station is deleted',
  'the other line is deleted',
  'it is attributed again',
] as const;

type Step = (typeof STEPS)[number];

interface History {
  readonly runs: readonly Ran[];
  readonly said: (typeof SAID)[number];
  readonly steps: readonly Step[];
}

const lineNamed = (station: Station): string =>
  station === 'another line' ? 'line_2' : 'line_1';

// A task never leaves its line, so a correction moves only between runs of one line.
const movesAcrossLines = ({ runs, said, steps }: History): boolean =>
  said === 'a review kept with the run it was said during' &&
  steps.includes('it is attributed again') &&
  new Set(runs.map((each) => lineNamed(each.at))).size > 1;

const HISTORIES: readonly History[] = sequences(RAN, 2)
  .flatMap((runs) =>
    SAID.flatMap((said) =>
      sequences(STEPS, 4)
        .filter((steps) => steps.includes('it is said'))
        .map((steps) => ({ runs, said, steps })),
    ),
  )
  .filter((history) => !movesAcrossLines(history));

interface Outcome {
  // The run it counts for, by its place among the runs.
  readonly run: number | null;
  // The line it is recorded on, which learns from it.
  readonly line: string | null;
  // Why it counts for none, when Spotlight keeps it as such.
  readonly without: string | null;
}

// ---- The model ----

const expectedOf = ({ runs, said, steps }: History): readonly Outcome[] => {
  const last = runs.length - 1;
  const wrote = runs.map((each) => each.commits).lastIndexOf(true);
  // The run that did the work it is about.
  const did = said !== 'a message' && wrote >= 0 ? wrote : last;
  const deleted = new Set<Station>();
  // The build station is on the line of the task, which can still learn from its runs.
  const learns = (at: Station): boolean =>
    at !== 'another line' || !deleted.has(at);
  const countsFor = (run: number): Outcome => ({
    run,
    line: lineNamed(runs[run].at),
    without: null,
  });
  let outcome: Outcome = { run: null, line: null, without: null };

  const heard = (): Outcome => {
    if (outcome.run !== null || outcome.without !== null) {
      return outcome;
    }
    if (did < 0) {
      return {
        run: null,
        line: null,
        without: said === 'a review on GitHub' ? 'no-run-before' : null,
      };
    }
    if (said === 'a review kept with the run it was said during') {
      return countsFor(last);
    }

    return learns(runs[did].at)
      ? countsFor(did)
      : { run: null, line: null, without: 'line-gone' };
  };

  return steps.map((step) => {
    switch (step) {
      case 'it is said':
        outcome = heard();
        break;
      case 'the build station is deleted':
        deleted.add('build');
        break;
      case 'the other line is deleted':
        deleted.add('another line');
        break;
      case 'it is attributed again':
        outcome = outcome.run === null ? outcome : countsFor(did);
    }

    return outcome;
  });
};

// ---- The driver ----

const NOW = new Date('2026-12-27T10:00:00.000Z');
const WORKSPACE = WorkspaceId.of('ws_1');
const TEAM = TeamId.of('team_1');
const TASK = TaskId.of('task_1');
const LINE = LineId.of(lineNamed('build'));
const OTHER_LINE = LineId.of(lineNamed('another line'));
const ADA = UserId.of('user_ada');
const PULL_REQUEST = 'https://github.com/acme/api/pull/7';
const PLACE = CorrectionPlace.of({ repository: Repository.of('acme/api') });
const WORDS = 'Use the shared date helper, not a new one';

const lineOf = (station: Station): LineId => LineId.of(lineNamed(station));

const commitOf = (commits: number): string => `${commits}`.repeat(40);

const walked = async ({
  runs,
  said,
  steps,
}: History): Promise<readonly Outcome[]> => {
  const deleted = new Set<Station>();
  const stored = new Map<string, Correction>();
  const without = new Map<string, string>();
  const idOf = (at: number) => RunId.of(`run_${at}`);
  const agentRun = ({ at: station }: Ran, at: number): AgentRun => ({
    runId: idOf(at),
    lineId: deleted.has(station) ? null : lineOf(station),
    stationId: StationId.of(station),
    orderedAt: new Date(NOW.getTime() - (runs.length - at) * 60_000),
  });
  const history = partial<TaskHistoryPort>({
    agentRuns: async () => runs.map(agentRun),
    agentRunBefore: async () => runs.map(agentRun).pop() ?? null,
    pullRequestWrites: async () => [],
  });
  const commitsBefore = (at: number) =>
    runs.slice(0, at).filter((each) => each.commits).length;
  const outputs = new TaskRunOutputs(
    history,
    partial<RunFactsPort>({
      of: async (ids) =>
        runs
          .map((_, at) =>
            partial<RunFacts>({
              runId: idOf(at),
              line: lineOf(runs[at].at),
              startedFrom: {
                attempt: 1,
                archiveId: null,
                archiveRestoredFrom: null,
                at: NOW,
                checkouts: [
                  { path: 'api', commit: commitOf(commitsBefore(at)) },
                ],
              },
              endHeads: [
                { path: 'api', commit: commitOf(commitsBefore(at + 1)) },
              ],
            }),
          )
          .filter((each) => ids.some((id) => id.equals(each.runId))),
    }),
    partial<RunJournalReaderPort>({ changesOfTask: async () => [] }),
    partial<RunJournalReadingsPort>({ workingCopyPathsIn: () => [] }),
    partial<StoredLinesPort>({
      among: async (ids) =>
        ids.filter(
          (id) => !(id.equals(OTHER_LINE) && deleted.has('another line')),
        ),
    }),
  );
  const task = {
    id: TASK,
    workspaceId: WORKSPACE,
    teamId: TEAM,
    lineId: LINE,
    title: 'Write the README',
    finishedAt: null,
    pullRequests: [{ url: PULL_REQUEST, merged: false, closed: false }],
  };
  const work = partial<WorkPort>({
    task: async () => task,
    taskWithPullRequest: async () => TASK,
    message: async () => ({
      position: 3,
      voice: 'person',
      author: ADA,
      text: WORDS,
      at: NOW,
      movedTo: null,
    }),
    producingRuns: () => outputs.ofTask(TASK),
    agentRunBefore: (of, at) => outputs.runBefore(of, at),
  });
  const store = async (correction: Correction): Promise<void> => {
    stored.set(correction.id.value, correction);
  };
  const corrections = partial<CorrectionRepository>({
    withKey: async (_, key) =>
      [...stored.values()].find((each) => each.key === key) ?? null,
    add: store,
    save: store,
    readCauseLater: async () => {},
    unattributed: async (_most, after) => (after ? [] : [...stored.values()]),
    find: async () => [...stored.values()],
    attributed: async () => {},
  });
  const transaction = {
    inTransaction: async <T,>(inside: () => Promise<T>) => inside(),
  };
  const clock = { now: () => NOW, sleep: async () => {} };
  const logger = partial<LoggerPort>({ info: () => {}, warn: () => {} });
  const lines = partial<LinesPort>({
    line: async () =>
      partial<MaintainedLine>({
        id: LINE,
        repositories: ['acme/api'],
        stations: [],
      }),
  });
  const recording = new RecordCorrections(
    work,
    partial<PeoplePort>({ viewerOf: async () => partial<TeamViewer>({}) }),
    lines,
    corrections,
    partial<CorrectionsWithoutRunPort>({
      add: async (each) => {
        without.set(each.key, each.reason);
      },
      remove: async () => {
        without.clear();
      },
    }),
    partial<TaskGroupingRepository>({ ofTaskLocked: async () => null }),
    { generate: () => 'correction_1' },
    transaction,
    logger,
    clock,
    { mergedAt: async () => new Map() },
  );
  const attribution = new AttributeCorrections(
    corrections,
    partial<PatternRepository>({ ofLineLocked: async () => [] }),
    work,
    lines,
    clock,
    transaction,
    logger,
    entriesApart(() => NOW).apart,
  );

  const hears = async (): Promise<void> => {
    if (said === 'a message') {
      return recording.noted(TASK, 3, 'message');
    }
    if (said === 'a review on GitHub') {
      return recording.reviewed({
        workspaceId: WORKSPACE,
        pullRequest: PULL_REQUEST,
        repository: 'acme/api',
        reviewId: 900,
        body: WORDS,
        approves: false,
        outside: false,
        reviewedHead: null,
        at: NOW,
      });
    }

    const during = runs.length - 1;

    if (during >= 0 && stored.size === 0) {
      await store(
        Correction.noted({
          id: CorrectionId.of('correction_1'),
          workspaceId: WORKSPACE,
          teamId: TEAM,
          lineId: lineOf(runs[during].at),
          stationId: StationId.of(runs[during].at),
          taskId: TASK,
          runId: idOf(during),
          source: 'review-comment',
          key: 'review:900',
          text: WORDS,
          place: PLACE,
          pair: null,
          reviewedHead: null,
          notePosition: null,
          author: null,
          at: NOW,
        }),
      );
    }
  };
  const takes = async (step: Step): Promise<void> => {
    switch (step) {
      case 'it is said':
        return hears();
      case 'the build station is deleted':
        deleted.add('build');
        return;
      case 'the other line is deleted':
        deleted.add('another line');
        return;
      case 'it is attributed again':
        return attribution.processDue();
    }
  };
  const all: Outcome[] = [];

  for (const step of steps) {
    await takes(step);
    const found = stored.values().next().value;
    const run = found
      ? runs.findIndex((_, at) => idOf(at).equals(found.runId))
      : null;

    all.push({
      run,
      line: found?.lineId.value ?? null,
      without: without.values().next().value ?? null,
    });
  }

  return all;
};

oracleProperty({
  id: 'maintenance-corrected-run',
  law: {
    statement:
      'A correction counts for the run that did the work it is about, on the line of that run, or for none; deleting a station or a line never makes it count for another run. Words on the task are about the last run before them, a review on GitHub about the last run that committed, or the last run when none did. When the station of that run is deleted before the correction is said, it still counts for that run, on the line the run was ordered with; when that line is deleted too, it counts for no run, and Spotlight keeps it with why, once. When the station or the line is deleted afterwards, the correction stays with its run, also when it is attributed again or heard again. Without any run, Spotlight keeps a review and says so, and leaves words on the task.',
    authority:
      "record-corrections.service.spec.ts: 'keeps a message about the run of a deleted station as one no run can take', 'gives a review to no earlier run when the station of the run that wrote the code is deleted' and 'counts a message once, though its station is deleted before Spotlight hears it again'. task-run-outputs.service.spec.ts: 'gives a run whose station is deleted %s'. corrections-after-deleted-stations.e2e-spec.ts has the same with the database.",
    limits:
      'At most two runs and four steps, in one repository. A task never leaves its line (Task.relocated finds both stations on one line), so runs on two lines stand here only for a line that is deleted, and a correction moved between two such runs is left out. That the database still names the runs of a deleted station, and that the corrections of a deleted line are erased, is in the e2e tests. Which run a review on a commit is about is in the oracle maintenance-reviewed-run; send-backs are in maintenance-sent-back-work.',
  },
  owns: [
    'src/contexts/maintenance/application/services/record-corrections.service.ts#RecordCorrections.recorded',
    'src/contexts/maintenance/application/services/record-corrections.service.ts#RecordCorrections.producingRun',
    'src/contexts/maintenance/application/services/attribute-corrections.service.ts#AttributeCorrections.attributionsOf',
    'src/contexts/work/application/services/task-run-outputs.service.ts#TaskRunOutputs.ofTask',
    'src/contexts/work/application/services/task-run-outputs.service.ts#TaskRunOutputs.runBefore',
    'src/contexts/work/application/services/task-run-outputs.service.ts#TaskRunOutputs.onTheirLines',
  ],
  histories: HISTORIES,
  label: ({ runs, said, steps }) =>
    `${runs.map((each) => `${each.at}${each.commits ? ' commits' : ''}`).join(', ') || 'no run'}; ${said}: ${steps.join('; ')}`,
  model: expectedOf,
  driver: noting(async (history, observe) => {
    observe('steps', await walked(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'steps',
      'the run that did the work, or none',
      seen(observations, 'steps'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'it counts for a run that did not do the work',
      law: 'the run that did the work, or none',
      history: { enumerated: 0 },
      corrupt: saying('steps', [{ run: 0, line: 'line_1', without: null }]),
    },
    {
      name: 'it is recorded on another line than its run',
      law: 'the run that did the work, or none',
      history: {
        enumerated: HISTORIES.findIndex(
          ({ runs, said, steps }) =>
            runs.length === 1 &&
            runs[0].at === 'build' &&
            said === 'a message' &&
            steps.length === 1,
        ),
      },
      corrupt: saying('steps', [{ run: 0, line: 'line_2', without: null }]),
    },
  ],
});
