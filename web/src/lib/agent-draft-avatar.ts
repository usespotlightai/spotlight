import type { AvatarStateDefinition } from 'open-bot-avatar';

import { FACING } from '@/lib/agent-avatar';
import type { AgentMove } from '@/lib/agent-moves';

// What a new agent reacts to while someone makes it.
export type DraftStage =
  | 'unnamed'
  | 'typing'
  | 'refused'
  | 'named'
  | 'creating';

type DraftProgress = {
  readonly name: string;
  // The name once nobody types it any more.
  readonly settledName: string;
  readonly refused: boolean;
  readonly creating: boolean;
};

export const draftStage = ({
  name,
  settledName,
  refused,
  creating,
}: DraftProgress): DraftStage => {
  if (creating) {
    return 'creating';
  }

  if (name === '') {
    return 'unnamed';
  }

  // A longer name can start with one that is taken.
  if (name !== settledName) {
    return 'typing';
  }

  return refused ? 'refused' : 'named';
};

const curious: AvatarStateDefinition['pose'] = (at) => {
  // Looks to one side, then to the other, and between them at the reader.
  const aside = Math.max(-1, Math.min(1, 2.4 * at.wave(5.2) ** 3));

  return {
    ...at.rest(0.9),
    yaw: at.base.yaw + FACING + 0.4 * aside,
    roll: 6 * at.wave(2.6),
    lift: -1.5 * (1 + at.wave(1.3)),
    sx: 1 - 0.02 * at.wave(1.3),
    sy: 1 + 0.035 * at.wave(1.3),
    gazeX: aside,
    gazeY: 0.1,
  };
};

export const DRAFT_STATES: Record<DraftStage, AvatarStateDefinition> = {
  unnamed: { id: 'agent-draft-unnamed', pose: curious },
  // Reads the name below it, and bobs along.
  typing: {
    id: 'agent-draft-typing',
    pose: (at) => ({
      ...at.base,
      yaw: at.base.yaw + FACING + 0.12 * at.wave(1.6),
      pitch: -0.3,
      roll: 4 * at.wave(1.2),
      lift: -3 * Math.abs(at.wave(0.9)),
      gazeX: 0.5 * at.wave(1.6),
      gazeY: 1,
    }),
  },
  refused: {
    id: 'agent-draft-refused',
    pose: (at) => ({
      ...at.rest(1.2),
      yaw: at.base.yaw + FACING,
      roll: 8,
      sy: 0.96,
      gazeX: 0,
      gazeY: 0.5,
      squintL: 0.55,
      squintR: 0.15,
    }),
  },
  named: { id: 'agent-draft-named', pose: curious },
  creating: {
    id: 'agent-draft-creating',
    pose: (at) => ({
      ...at.base,
      yaw: at.base.yaw + FACING,
      roll: 7 * at.wave(0.9),
      lift: -9 * Math.abs(at.wave(0.9)),
      eyes: { arc: 1, slit: 0 },
    }),
  },
};

export const moveInto = (
  stage: DraftStage,
  before: DraftStage,
): AgentMove | null => {
  if (stage === 'refused' && before !== 'refused') {
    return 'refuse';
  }

  if (stage === 'creating' && before !== 'creating') {
    return 'hop';
  }

  // Not when a creation failed: then it was named before.
  return stage === 'named' && before === 'typing' ? 'hop' : null;
};
