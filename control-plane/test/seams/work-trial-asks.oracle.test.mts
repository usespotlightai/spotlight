// What the notes of a task say of a run that is tried again: whether it went on with an answer, and what sent it back.
//
//   run 1 asks, Ada says "no", run 1 passes  // → went on; tried up to its ask; sent back by "no"
//   run 1 asks, run 1 passes, Ada says "no"  // → went on, with no reply to its ask: not tried at all
//   run 1 passes, Ada says "no"              // → tried whole; sent back by "no"
//   run 1 passes, run 2 passes, Ada says "no" // → what she says is of run 2
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { TaskNote } from '@work/domain/entities/task-note.entity';
import { sentBackFeedbackOf } from '@work/domain/services/feedback-after';
import {
  trialNotesOf,
  trialReachOf,
  trialStandingOnLineOf,
  wentOnAfterAskingIn,
} from '@work/domain/services/trialability';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';

import { noting, saying, seen, sequences } from './histories';

const NOW = new Date(Date.UTC(2026, 9, 1, 9));
const BUILD = StationId.of('station_build');
const RUN = RunId.of('run_1');

const STEPS = [
  'the run asks',
  'the run passes',
  'a person replies',
  'a person decides',
  'another run passes',
  'a tool reports',
] as const;

type Step = (typeof STEPS)[number];

const ADA = Voice.person(UserId.of('user_ada'));

const WRITTEN: Record<
  Step,
  Pick<Parameters<typeof TaskNote.of>[0], 'voice' | 'kind' | 'form'>
> = {
  'the run asks': { voice: Voice.station(RUN), kind: 'asked' },
  'the run passes': { voice: Voice.station(RUN), kind: 'passed' },
  'a person replies': { voice: ADA, kind: 'message' },
  'a person decides': { voice: ADA, kind: 'answered', form: 'decision' },
  'another run passes': {
    voice: Voice.station(RunId.of('run_2')),
    kind: 'passed',
  },
  'a tool reports': { voice: Voice.world(), kind: 'message' },
};

const wordsAt = (place: number): string => `Note ${String(place)}.`;

const notesOf = (steps: readonly Step[]): readonly TaskNote[] =>
  steps.map((step, place) =>
    TaskNote.of({
      position: NotePosition.of(place),
      station: StationName.of('Build'),
      stationId: BUILD,
      body: TaskNoteBody.of(wordsAt(place)),
      at: NOW,
      ...WRITTEN[step],
    }),
  );

const ofTheRun = (step: Step): boolean => step.startsWith('the run');
const ofAPerson = (step: Step): boolean => step.startsWith('a person');

const LAWS = {
  reach:
    'a run that went on with an answer is tried only up to an ask that a person replied to',
  sentBack:
    'a run is sent back by the reply to its first ask, or by what people said after it',
} as const;

oracleProperty({
  id: 'work-trial-asks',
  law: {
    statement:
      'A run went on after asking when it wrote another note after its first question. Such a run is not tried whole, as a replay cannot give the answer. It is tried only up to its first question, only when that is asked for, and only when a person answered that question before the run wrote again; it then stands for work that people sent back. What sent it back is that reply, in words. Any other run is tried whole, and what sent it back is what people said after its last note, until another run wrote one. A decision on an approval has no words.',
    authority:
      "trialability.spec.ts: 'finds a run that wrote again after its ask', 'keeps a run whose ask was its last note, or that never asked', 'reaches only up to a run’s first ask when asked to and a person replied to that ask (R10-18)' and 'finds none when the reply came only after the run went on, or the run never asked'; feedback-after.spec.ts: 'reads the notes of people after the run, up to the next run', 'reads nothing for a run that left no note' and 'reads a run that went on after asking as sent back by the reply to its first ask (R10-18)'.",
    limits:
      'Up to five notes of a task. A decision counts as the reply to a question that asked for an approval, and leaves nothing that sent the run back: this is what the code does, not a rule that is written down.',
  },
  owns: [
    'src/contexts/work/domain/services/trialability.ts#wentOnAfterAsking',
    'src/contexts/work/domain/services/trialability.ts#wentOnAfterAskingIn',
    'src/contexts/work/domain/services/trialability.ts#replyToFirstAskOf',
    'src/contexts/work/domain/services/trialability.ts#trialReachOf',
    'src/contexts/work/domain/services/trialability.ts#trialStandingOnLineOf',
    'src/contexts/work/domain/services/feedback-after.ts#feedbackAfter',
    'src/contexts/work/domain/services/feedback-after.ts#sentBackFeedbackOf',
  ],
  histories: sequences(STEPS, 5),
  label: (steps) => steps.join('; ') || 'no notes',
  model: (steps) => {
    let ask: number | null = null;
    let wrote: number | null = null;
    let wentOn = false;
    let reply: number | null = null;

    for (const [place, step] of steps.entries()) {
      if (ofTheRun(step)) {
        wentOn ||= ask !== null;
        wrote = place;
        if (step === 'the run asks') {
          ask ??= place;
        }
      } else if (ofAPerson(step) && ask !== null && !wentOn) {
        reply ??= place;
      }
    }

    const saidAfter = (last: number): readonly number[] => {
      const next = steps.findIndex(
        (step, place) => place > last && step === 'another run passes',
      );

      return steps.flatMap((step, place) =>
        step === 'a person replies' &&
        place > last &&
        (next === -1 || place < next)
          ? [place]
          : [],
      );
    };
    const sentBackAt =
      wentOn && reply !== null
        ? [reply].filter((place) => steps[place] === 'a person replies')
        : wrote === null
          ? []
          : saidAfter(wrote);

    return {
      reach: {
        wentOn,
        asked: reply === null ? 'whole-run' : 'up-to-its-ask',
        notAsked: 'whole-run',
        block: wentOn ? 'asked-a-person' : null,
        sentBackOnly: wentOn && reply !== null,
        replyToFirstAsk: wentOn ? reply : null,
      },
      sentBack: sentBackAt.map(wordsAt),
    };
  },
  driver: noting<readonly Step[]>((steps, observe) => {
    const notes = notesOf(steps);
    const trialNotes = trialNotesOf(notes, RUN);
    const wentOn = wentOnAfterAskingIn(notes, RUN);
    const standing = trialStandingOnLineOf(
      {
        inWorkspace: true,
        taskId: TaskId.of('task_1'),
        stationId: BUILD,
        ended: true,
        startedFrom: true,
        archive: 'stored',
        briefed: true,
        taskExists: true,
        wentOnAfterAsking: wentOn,
      },
      null,
      trialNotes,
    );

    observe('reach', {
      wentOn,
      asked: trialReachOf(true, trialNotes),
      notAsked: trialReachOf(false, trialNotes),
      block: standing.block?.reason ?? null,
      sentBackOnly: standing.sentBackOnly,
      replyToFirstAsk: standing.replyToFirstAsk,
    });
    observe('sentBack', sentBackFeedbackOf(notes, RUN));
  }),
  check: (_steps, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('reach', LAWS.reach, seen(observations, 'reach'), expected.reach) ??
    differs(
      'sentBack',
      LAWS.sentBack,
      seen(observations, 'sentBack'),
      expected.sentBack,
    ) ??
    pass,
  calibrations: [
    {
      name: 'a run without notes went on',
      law: LAWS.reach,
      history: { enumerated: 0 },
      corrupt: saying('reach', { wentOn: true }),
    },
    {
      name: 'a run without notes was sent back',
      law: LAWS.sentBack,
      history: { enumerated: 0 },
      corrupt: saying('sentBack', ['Note 0.']),
    },
  ],
});
