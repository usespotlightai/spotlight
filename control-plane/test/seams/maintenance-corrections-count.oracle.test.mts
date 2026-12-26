// Whether what somebody says about a run counts against that run, once and only once, whatever order Spotlight hears of it in.
//
//   a message sends the work back; Spotlight hears of the message, then of the send-back  // → one correction, and it counts
//   the same, heard the other way round                                                   // → the same
//   a team member takes it back                                                           // → it counts no more
//   GitHub says again that the review was dismissed, after a member undid that            // → it still counts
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
import { CorrectionRetractions } from '@maintenance/application/services/correction-retractions.service';
import { RecordCorrections } from '@maintenance/application/services/record-corrections.service';
import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import { TaskGrouping } from '@maintenance/domain/aggregates/task-grouping.aggregate';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { TaskGroupingRepository } from '@maintenance/domain/repositories/task-grouping.repository';
import {
  NOT_A_PATTERN,
  patternClassification,
} from '@maintenance/domain/value-objects/correction-classification.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

// ---- What is said, and what happens to it ----

const SAID = [
  'a message while the run works',
  'a message that only asks to try again',
  'a message that sends the work back, only to try again',
  'a message that sends the work back',
  'a message that holds the task',
  'a review on GitHub',
  'the review of another station',
] as const;

type Said = (typeof SAID)[number];

const AFTERWARDS = [
  'grouping finds a mistake in it',
  'grouping finds no mistake in it',
  'the base turns out to have moved',
  'a member takes it back',
  'a member undoes that',
] as const;

const STEPS_OF = {
  'a message while the run works': ['Spotlight hears the words', ...AFTERWARDS],
  'a message that only asks to try again': [
    'Spotlight hears the words',
    ...AFTERWARDS,
  ],
  'a message that sends the work back, only to try again': [
    'Spotlight hears the words',
    'Spotlight hears what they did',
    ...AFTERWARDS,
  ],
  'a message that sends the work back': [
    'Spotlight hears the words',
    'Spotlight hears what they did',
    ...AFTERWARDS,
  ],
  'a message that holds the task': [
    'Spotlight hears the words',
    'Spotlight hears what they did',
    ...AFTERWARDS,
  ],
  'a review on GitHub': [
    'Spotlight hears the words',
    'GitHub says that the review was dismissed',
    ...AFTERWARDS,
  ],
  'the review of another station': ['Spotlight hears the words', ...AFTERWARDS],
} as const satisfies Record<Said, readonly string[]>;

type Step = (typeof STEPS_OF)[Said][number];

interface History {
  readonly said: Said;
  readonly steps: readonly Step[];
}

const ONLY_RETRIES: ReadonlySet<Said> = new Set([
  'a message that only asks to try again',
  'a message that sends the work back, only to try again',
]);

const HISTORIES: readonly History[] = SAID.flatMap((said) =>
  sequences<Step>(STEPS_OF[said], 4)
    .filter((steps) => steps.length > 0)
    .map((steps) => ({ said, steps })),
);

interface Outcome {
  readonly corrections: number;
  readonly counts: boolean;
  // Spotlight has yet to group the corrections of the task.
  readonly toGroup: boolean;
  // Spotlight has yet to ask GitHub whether the base moved under the run.
  readonly toAsk: boolean;
  // Whoever judges the run heard in this step that it reads otherwise now.
  readonly told: boolean;
}

// ---- The model ----

const expectedOf = ({ said, steps }: History): readonly Outcome[] => {
  const onlyRetries = ONLY_RETRIES.has(said);
  const isMessage = said.startsWith('a message');
  let recorded = false;
  let acted = false;
  let excuse: 'none' | 'a retry' | 'the base moved' | 'taken back' = 'none';
  let mistake: boolean | 'unknown' = 'unknown';
  let undone = false;
  let dismissed = false;
  let toGroup = false;
  let toAsk = false;

  // An act counts by itself, words only for a mistake that grouping found, and so does what the base explains in part.
  const counts = (): boolean =>
    recorded && ((acted && excuse === 'none') || mistake === true);

  const takesBack = (): boolean => {
    if (!recorded || excuse === 'taken back') {
      return false;
    }
    excuse = 'taken back';
    mistake = false;
    toAsk = false;
    return true;
  };

  const records = (): void => {
    recorded = true;
    toGroup = true;
    toAsk = acted || !isMessage;
    if (onlyRetries) {
      excuse = 'a retry';
      mistake = false;
    }
  };

  // Whether the step tells whoever judges the run.
  const tells = (step: Step): boolean => {
    const before = counts();

    switch (step) {
      case 'Spotlight hears the words':
        if (recorded) {
          return false;
        }
        records();
        return dismissed ? takesBack() : false;
      case 'Spotlight hears what they did':
        if (acted) {
          return false;
        }
        acted = true;
        if (recorded) {
          toAsk = true;
        } else {
          records();
        }
        return counts() !== before;
      case 'GitHub says that the review was dismissed':
        dismissed = true;
        return undone ? false : takesBack();
      case 'grouping finds a mistake in it':
      case 'grouping finds no mistake in it':
        toGroup = false;
        if (!recorded || mistake !== 'unknown') {
          return false;
        }
        mistake = step === 'grouping finds a mistake in it';
        return !before;
      case 'the base turns out to have moved':
        if (!toAsk) {
          return false;
        }
        toAsk = false;
        if (excuse !== 'none') {
          return false;
        }
        excuse = 'the base moved';
        mistake = 'unknown';
        return true;
      case 'a member takes it back':
        return takesBack();
      case 'a member undoes that':
        if (excuse !== 'taken back') {
          return false;
        }
        excuse = 'none';
        mistake = 'unknown';
        undone = true;
        toGroup = true;
        toAsk = acted || !isMessage;
        return true;
    }
  };

  return steps.map((step) => {
    const told = tells(step);

    return {
      corrections: recorded ? 1 : 0,
      counts: counts(),
      toGroup,
      toAsk,
      told,
    };
  });
};

// ---- The driver ----

const NOW = new Date('2026-12-24T10:00:00.000Z');
const WORKSPACE = WorkspaceId.of('ws_1');
const TEAM = TeamId.of('team_1');
const TASK = TaskId.of('task_1');
const LINE = LineId.of('line_1');
const BUILD = StationId.of('station_build');
const REVIEW = StationId.of('station_review');
const RUN = RunId.of('run_1');
const REVIEWING_RUN = RunId.of('run_review');
const ADA = UserId.of('user_ada');
const PULL_REQUEST = 'https://github.com/acme/api/pull/7';

const JUDGED_AGAIN: ReadonlySet<string> = new Set([
  'correction.fault-changed',
  'correction.found-no-fault',
  'correction.caused-outside',
  'correction.retracted',
  'correction.restored',
]);

const walked = async ({
  said,
  steps,
}: History): Promise<readonly Outcome[]> => {
  const stored = new Map<string, Correction>();
  const toAsk = new Set<string>();
  let grouping = TaskGrouping.decided({
    taskId: TASK,
    workspaceId: WORKSPACE,
    teamId: TEAM,
    lineId: LINE,
  }).grouped();
  let dismissed = false;
  let told = false;
  let ids = 0;

  const store = async (correction: Correction): Promise<void> => {
    stored.set(correction.id.value, correction);
    told =
      correction
        .pullEvents()
        .some(
          (each) =>
            JUDGED_AGAIN.has(each.kind) &&
            'runId' in each &&
            each.runId === RUN,
        ) || told;
  };
  const corrections = partial<CorrectionRepository>({
    withKey: async (_, key) =>
      [...stored.values()].find((each) => each.key === key) ?? null,
    withKeyIn: async (_, key) =>
      [...stored.values()].filter((each) => each.key === key),
    add: store,
    save: store,
    readCauseLater: async (id) => {
      toAsk.add(id.value);
    },
    causeKnown: async (id) => {
      toAsk.delete(id.value);
    },
    causeRead: async (read) => {
      read.forEach((id) => toAsk.delete(id.value));
    },
  });
  const groupings = partial<TaskGroupingRepository>({
    ofTask: async () => grouping,
    ofTaskLocked: async () => grouping,
    add: async () => {},
    save: async (saved: TaskGrouping) => {
      grouping = saved;
    },
  });
  const note = {
    position: 3,
    voice: 'person' as const,
    author: ADA,
    text: ONLY_RETRIES.has(said)
      ? 'The limit has reset; try again.'
      : 'Use the shared date helper, not a new one',
    at: NOW,
    movedTo: null,
  };
  const transaction = {
    inTransaction: async <T,>(work: () => Promise<T>) => work(),
  };
  const clock = { now: () => NOW, sleep: async () => {} };
  const logger = partial<LoggerPort>({ info: () => {}, warn: () => {} });
  const stations = [BUILD, REVIEW].map((id) => ({
    id,
    name: id.value,
    prompt: null,
    delivers: 'itself' as const,
    deliveryNote: null,
  }));
  const recording = new RecordCorrections(
    partial<WorkPort>({
      task: async (id) => ({
        id,
        workspaceId: WORKSPACE,
        teamId: TEAM,
        lineId: LINE,
        title: 'Write the README',
        finishedAt: null,
        pullRequests: [{ url: PULL_REQUEST, merged: false, closed: false }],
      }),
      taskWithPullRequest: async () => TASK,
      message: async () => note,
      saidWith: async () => note,
      personNoteAt: async () => note,
      stopAnswered: async () => null,
      producingRuns: async () => [],
      agentRunBefore: async () => ({
        runId: RUN,
        lineId: LINE,
        stationId: BUILD,
      }),
      triggersOf: async () =>
        new Map([
          [
            REVIEWING_RUN.value,
            { kind: 'hand-over' as const, runId: RUN, stationId: BUILD },
          ],
        ]),
      handoverNotes: async () => [
        { runId: REVIEWING_RUN, position: 4, text: note.text, at: NOW },
      ],
    }),
    partial<PeoplePort>({ viewerOf: async () => partial<TeamViewer>({}) }),
    partial<LinesPort>({
      line: async () =>
        partial<MaintainedLine>({
          id: LINE,
          repositories: ['acme/api'],
          stations,
        }),
    }),
    corrections,
    partial<CorrectionsWithoutRunPort>({ remove: async () => {} }),
    groupings,
    { generate: () => `correction_${++ids}` },
    transaction,
    logger,
    clock,
    { mergedAt: async () => new Map() },
  );
  const retractions = new CorrectionRetractions(
    corrections,
    groupings,
    { dismissed: async () => dismissed },
    { sendBackCauseChanged: async () => {} },
    { sidesChanged: async () => {} },
    { noteStation: async () => null, task: async () => null },
    transaction,
    clock,
    logger,
  );

  const hears = async (): Promise<void> => {
    switch (said) {
      case 'a review on GitHub':
        await recording.reviewed({
          workspaceId: WORKSPACE,
          pullRequest: PULL_REQUEST,
          repository: 'acme/api',
          reviewId: 900,
          body: note.text,
          approves: false,
          outside: false,
          reviewedHead: null,
          at: NOW,
        });
        await retractions.reviewRecorded(WORKSPACE, PULL_REQUEST, 900);
        return;
      case 'the review of another station':
        await recording.passed({
          taskId: TASK,
          runId: REVIEWING_RUN,
          from: REVIEW,
          to: BUILD,
          at: NOW,
        });
        return;
      case 'a message while the run works':
      case 'a message that only asks to try again':
      case 'a message that sends the work back, only to try again':
      case 'a message that sends the work back':
      case 'a message that holds the task':
        await recording.noted(TASK, note.position, 'message');
    }
  };
  const takes = async (step: Step): Promise<void> => {
    const found = stored.values().next().value;

    switch (step) {
      case 'Spotlight hears the words':
        return hears();
      case 'Spotlight hears what they did':
        return said === 'a message that holds the task'
          ? recording.held(TASK, ADA, NOW)
          : recording.actedOn({
              taskId: TASK,
              action: 'sent-back',
              by: ADA,
              at: NOW,
              notePosition: note.position,
            });
      case 'GitHub says that the review was dismissed':
        dismissed = true;
        return retractions.reviewDismissed(WORKSPACE, 900);
      case 'grouping finds a mistake in it':
      case 'grouping finds no mistake in it':
        grouping = grouping.grouped();
        if (found && !found.classified) {
          await store(
            found.classifiedAs(
              step === 'grouping finds no mistake in it'
                ? NOT_A_PATTERN
                : patternClassification({
                    key: 'own-date-helper',
                    summary: 'The agent wrote its own date helper.',
                    type: 'codebase',
                  }),
            ),
          );
        }
        return;
      case 'the base turns out to have moved':
        if (found && toAsk.delete(found.id.value)) {
          await store(found.causedOutside('base-moved'));
        }
        return;
      case 'a member takes it back':
        if (found) {
          await retractions.retract(found, ADA);
        }
        return;
      case 'a member undoes that':
        if (found) {
          await retractions.restore(found, ADA);
        }
        return;
    }
  };

  const all: Outcome[] = [];

  for (const step of steps) {
    told = false;
    await takes(step);
    all.push({
      corrections: stored.size,
      counts: [...stored.values()].some((each) => each.faultsItsRun),
      toGroup: grouping.pending,
      toAsk: toAsk.size > 0,
      told,
    });
  }

  return all;
};

oracleProperty({
  id: 'maintenance-corrections-count',
  law: {
    statement:
      'What somebody says about the work of a run is one correction, however often Spotlight hears of it, and the same one whether it first hears the words or that they sent the work back or held the task. Sending back and holding count against the run by themselves. Words alone, a review among them, count only once grouping finds a mistake in them, and a message that only asks to try again never does, whether or not it sends the work back. When the base moved under the run, only a mistake that grouping then finds counts. Taken back by a member, or dismissed on GitHub before or after Spotlight heard of the review, it counts no more. A member can undo that: it is grouped again, and a later dismissal on GitHub does not take it back, though a member still can. Whenever it starts or stops counting, or turns out to hold no mistake, whoever judges the run hears so.',
    authority:
      "record-corrections.service.spec.ts: 'keeps a message that only asks to try again out of what corrects the station when it sends the work back, also when Spotlight hears of %s first (R11-P3-18)', 'records a send-back by message once, as a send-back, whichever event comes first', 'records a review body only once when GitHub sends it again' and 'records a send-back only once when the event comes again'. correction.aggregate.spec.ts: 'faults its run unless it is a message not yet found to correct a mistake', 'faults its run for the findings grouping still finds beside the conflict', 'is classified again once commit order finds its base moved after it was classified (R11-P3-13)', 'counts against its run again once undone and grouped afresh, and keeps who retracted and who undid it' and 'stays counted when a dismissal on GitHub comes again after a team member undid its retraction, though a member may retract it again'. correction-retractions.service.spec.ts: 'retracts a review’s correction recorded after its dismissal, as when recording it was retried'.",
    limits:
      'One thing said about one run, and at most four steps. No two steps happen at once: that the database keeps one correction for each thing said is in the e2e tests. The run it is about is always the last one before it: producing-run.spec.ts has the others. Grouping names one pattern or none. The history does not follow comments on a line of code, pushes or reverts.',
  },
  owns: [
    'src/contexts/maintenance/domain/aggregates/correction.aggregate.ts#Correction.noted',
    'src/contexts/maintenance/domain/aggregates/correction.aggregate.ts#Correction.faultFrom',
    'src/contexts/maintenance/domain/aggregates/correction.aggregate.ts#Correction.faultsItsRun',
    'src/contexts/maintenance/domain/aggregates/correction.aggregate.ts#Correction.awaitsClassification',
    'src/contexts/maintenance/domain/aggregates/correction.aggregate.ts#Correction.as',
    'src/contexts/maintenance/domain/aggregates/correction.aggregate.ts#Correction.causedOutside',
    'src/contexts/maintenance/domain/aggregates/correction.aggregate.ts#Correction.retracted',
    'src/contexts/maintenance/domain/aggregates/correction.aggregate.ts#Correction.retractedBy',
    'src/contexts/maintenance/domain/aggregates/correction.aggregate.ts#Correction.restoredBy',
    'src/contexts/maintenance/domain/aggregates/correction.aggregate.ts#Correction.classifiedAs',
    'src/contexts/maintenance/domain/aggregates/correction.aggregate.ts#Correction.causeReadAfterRecording',
    'src/contexts/maintenance/application/services/correction-retractions.service.ts#CorrectionRetractions.retract',
    'src/contexts/maintenance/application/services/correction-retractions.service.ts#CorrectionRetractions.restore',
    'src/contexts/maintenance/application/services/correction-retractions.service.ts#CorrectionRetractions.reviewDismissed',
    'src/contexts/maintenance/application/services/correction-retractions.service.ts#CorrectionRetractions.reviewRecorded',
    'src/contexts/maintenance/application/services/record-corrections.service.ts#RecordCorrections.actedAs',
    'src/contexts/maintenance/application/services/record-corrections.service.ts#RecordCorrections.recordedOn',
  ],
  histories: HISTORIES,
  label: ({ said, steps }) => `${said}: ${steps.join('; ')}`,
  model: expectedOf,
  driver: noting(async (history, observe) => {
    observe('steps', await walked(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'steps',
      'one correction, and whether it counts after each step',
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
      name: 'a message counts before grouping read it',
      law: 'one correction, and whether it counts after each step',
      history: { enumerated: 0 },
      corrupt: saying('steps', [
        {
          corrections: 1,
          counts: true,
          toGroup: true,
          toAsk: false,
          told: true,
        },
      ]),
    },
  ],
});
