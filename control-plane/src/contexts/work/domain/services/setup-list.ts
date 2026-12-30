import type { NewNote } from '@work/domain/aggregates/task.aggregate';
import type { TaskNote } from '@work/domain/entities/task-note.entity';
import {
  conversationsOf,
  stillOpen,
} from '@work/domain/services/conversations';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';

export interface SetupState {
  readonly connectedToGitHub: boolean;
  readonly hasHarness: boolean;
  // Agents run where the workspace has to give the model key of the default harness.
  readonly needsModelKey: boolean;
  // The workspace has a key that the default harness reads.
  readonly hasModelKey: boolean;
  readonly configured: boolean;
}

export const SETUP_STEPS = [
  'github',
  'harness',
  'model-key',
  'configuration',
] as const;

export type SetupStepKey = (typeof SETUP_STEPS)[number];

export const TAKEN: Record<SetupStepKey, (state: SetupState) => boolean> = {
  github: (state) => state.connectedToGitHub,
  harness: (state) => state.hasHarness,
  'model-key': (state) => state.hasModelKey,
  configuration: (state) => state.configured,
};

// The steps that this workspace has to take, in order.
export const stepsFor = (
  state: Pick<SetupState, 'needsModelKey'>,
): readonly SetupStepKey[] =>
  SETUP_STEPS.filter((step) => step !== 'model-key' || state.needsModelKey);

const setUp = (state: SetupState): boolean =>
  stepsFor(state).every((step) => TAKEN[step](state));

const ALL_DONE = 'Everything on this list is done.';

export const openSetupList = (notes: readonly TaskNote[]): TaskNote | null => {
  const openConversation = conversationsOf(notes.map((each) => each.kind)).find(
    stillOpen,
  );

  const opened = openConversation?.from.noteIn(notes);

  return opened?.form === 'setup' ? opened : null;
};

export const setupDoneNote = (
  notes: readonly TaskNote[],
  state: SetupState,
  at: Date,
  line: LineMap | null,
): NewNote | null => {
  const opened = openSetupList(notes);

  if (!opened || !setUp(state)) {
    return null;
  }

  return {
    line,
    body: TaskNoteBody.of(ALL_DONE),
    form: 'resolved',
    at,
    voice: Voice.station(),
  };
};
