import type { AvatarStateDefinition, Pose } from 'open-bot-avatar';

export type AgentMove = 'arrive' | 'hop' | 'turn' | 'refuse';

export const MOVE_SECONDS: Record<AgentMove, number> = {
  arrive: 1.5,
  hop: 1.1,
  turn: 1,
  refuse: 1,
};

// What a move adds to a pose. All of it is back at nothing when the move ends.
type Offset = {
  readonly yaw: number;
  readonly lift: number;
  // How much it smiles, 0 to 1.
  readonly smile: number;
  // How flat it is: above 0 pressed down, below 0 stretched.
  readonly squash: number;
  readonly size: number;
};

const NOTHING: Offset = { yaw: 0, lift: 0, smile: 0, squash: 0, size: 1 };

const shareOf = (seconds: number, from: number, to: number): number =>
  Math.min(1, Math.max(0, (seconds - from) / (to - from)));

const arch = (share: number): number => Math.sin(Math.PI * share);

const smooth = (share: number): number => share * share * (3 - 2 * share);

const smiled = (seconds: number, from: number, to: number): number =>
  smooth(shareOf(seconds, from, from + 0.15)) *
  (1 - smooth(shareOf(seconds, to - 0.25, to)));

// Crouches, jumps and lands.
const jumped = (seconds: number, from: number, height: number) => ({
  lift: -height * arch(shareOf(seconds, from + 0.12, from + 0.42)),
  squash:
    0.1 * arch(shareOf(seconds, from, from + 0.14)) -
    0.08 * arch(shareOf(seconds, from + 0.14, from + 0.36)) +
    0.09 * arch(shareOf(seconds, from + 0.4, from + 0.58)),
});

const OFFSETS: Record<AgentMove, (seconds: number) => Offset> = {
  // Waits until the dialog is there, grows past its size, and says hello.
  arrive: (seconds) => {
    const share = shareOf(seconds, 0.1, 0.6);
    const size =
      share === 1
        ? 1
        : 1 - Math.exp(-5 * share) * Math.cos(2.5 * Math.PI * share);

    return {
      ...NOTHING,
      ...jumped(seconds, 0.65, 12),
      size: Math.max(0.01, size),
      smile: smiled(seconds, 0.45, MOVE_SECONDS.arrive),
    };
  },
  hop: (seconds) => {
    const first = jumped(seconds, 0, 14);
    const second = jumped(seconds, 0.45, 8);

    return {
      ...NOTHING,
      lift: first.lift + second.lift,
      squash: first.squash + second.squash,
      smile: smiled(seconds, 0, MOVE_SECONDS.hop),
    };
  },
  turn: (seconds) => {
    const share = shareOf(seconds, 0, 0.75);

    return {
      ...NOTHING,
      yaw: 2 * Math.PI * smooth(share),
      lift: -9 * arch(share),
      squash: 0.1 * arch(shareOf(seconds, 0.72, 0.92)),
      smile: smiled(seconds, 0.1, MOVE_SECONDS.turn),
    };
  },
  refuse: (seconds) => {
    const share = shareOf(seconds, 0, MOVE_SECONDS.refuse);

    return {
      ...NOTHING,
      yaw: 0.7 * Math.sin(6 * Math.PI * share) * (1 - share ** 2),
    };
  },
};

// When each move started that is still going on.
export type Moves = ReadonlyMap<AgentMove, number>;

// A move that is still going on is not started again, so that it never jumps.
export const startMove = (
  moves: Moves,
  move: AgentMove,
  now: number,
): Moves => {
  const going = new Map(
    [...moves].filter(([each, from]) => now - from < MOVE_SECONDS[each]),
  );

  return going.has(move) ? going : going.set(move, now);
};

export const offsetAt = (moves: Moves, now: number): Offset =>
  [...moves]
    .filter(([move, from]) => now - from < MOVE_SECONDS[move])
    .map(([move, from]) => OFFSETS[move](now - from))
    .reduce(
      (all, each) => ({
        yaw: all.yaw + each.yaw,
        lift: all.lift + each.lift,
        smile: Math.max(all.smile, each.smile),
        squash: all.squash + each.squash,
        size: all.size * each.size,
      }),
      NOTHING,
    );

// Moves come on top of a state, so an agent can look at the cursor and hop.
export const withMoves = (
  state: AvatarStateDefinition,
  offset: () => Offset,
): AvatarStateDefinition => ({
  ...state,
  pose: (at) => {
    const usual: Pose = { ...at.base, ...state.pose(at) };
    const { yaw, lift, smile, squash, size } = offset();
    const open = 1 - smile;

    return {
      ...usual,
      yaw: usual.yaw + yaw,
      lift: usual.lift + lift,
      sx: usual.sx * size * (1 + 0.7 * squash),
      sy: usual.sy * size * (1 - squash),
      blink: usual.blink * open,
      squintL: usual.squintL * open,
      squintR: usual.squintR * open,
      eyes: {
        arc: usual.eyes.arc + (1 - usual.eyes.arc) * smile,
        slit: usual.eyes.slit * open,
      },
    };
  },
});
