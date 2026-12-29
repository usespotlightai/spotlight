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

// Calm, because someone reads and types right below it.
const curious: AvatarStateDefinition['pose'] = (at) => {
  // Now and then it looks to one side, and otherwise at the reader.
  const aside = at.wave(9) ** 3;

  return {
    ...at.rest(1.4),
    yaw: at.base.yaw + FACING + 0.25 * aside,
    roll: 2 * aside,
    gazeX: 0.8 * aside,
    gazeY: 0,
  };
};

export const DRAFT_STATES: Record<DraftStage, AvatarStateDefinition> = {
  unnamed: { id: 'agent-draft-unnamed', pose: curious },
  // Looks at the name below it, and does not react to single letters.
  typing: {
    id: 'agent-draft-typing',
    pose: (at) => ({
      ...at.rest(1.4),
      yaw: at.base.yaw + FACING,
      pitch: -0.12,
      roll: 0,
      gazeX: 0,
      gazeY: 0.8,
    }),
  },
  refused: {
    id: 'agent-draft-refused',
    pose: (at) => ({
      ...at.rest(1.2),
      yaw: at.base.yaw + FACING,
      roll: 4,
      gazeX: 0,
      gazeY: 0.5,
      squintL: 0.4,
      squintR: 0.15,
    }),
  },
  named: { id: 'agent-draft-named', pose: curious },
  creating: {
    id: 'agent-draft-creating',
    pose: (at) => ({
      ...at.rest(1.2),
      yaw: at.base.yaw + FACING,
      eyes: { arc: 1, slit: 0 },
    }),
  },
};

export const moveInto = (
  stage: DraftStage,
  before: DraftStage,
  // It hopped for a name already. Someone who types slowly settles often.
  hopped: boolean,
): AgentMove | null => {
  if (stage === 'refused' && before !== 'refused') {
    return 'refuse';
  }

  if (stage === 'creating' && before !== 'creating') {
    return 'hop';
  }

  return stage === 'named' && before === 'typing' && !hopped ? 'hop' : null;
};
