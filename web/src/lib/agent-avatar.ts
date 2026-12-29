import {
  type AvatarDefinition,
  type AvatarStateDefinition,
  BASE_YAW,
  type Pose,
  validateAvatar,
} from 'open-bot-avatar';

import { t } from '@/lib/i18n';

export const AGENT_SHAPES = [
  'flower',
  'diamond',
  'square',
  'clover',
  'star',
] as const;

export type AgentShape = (typeof AGENT_SHAPES)[number];

export const SHAPE_WORDS: Record<AgentShape, string> = {
  flower: t('agents.shape.flower'),
  diamond: t('agents.shape.diamond'),
  square: t('agents.shape.square'),
  clover: t('agents.shape.clover'),
  star: t('agents.shape.star'),
};

export const AGENT_COLORS = [
  '#F19D3A',
  '#E94045',
  '#3C82F5',
  '#5AC679',
  '#875CF3',
  '#EB4799',
  '#54B9A5',
  '#EC712D',
  '#97683C',
] as const;

type AgentColor = (typeof AGENT_COLORS)[number];

export const COLOR_WORDS: Record<AgentColor, string> = {
  '#F19D3A': t('agents.color.amber'),
  '#E94045': t('agents.color.red'),
  '#3C82F5': t('agents.color.blue'),
  '#5AC679': t('agents.color.green'),
  '#875CF3': t('agents.color.purple'),
  '#EB4799': t('agents.color.pink'),
  '#54B9A5': t('agents.color.teal'),
  '#EC712D': t('agents.color.orange'),
  '#97683C': t('agents.color.brown'),
};

export const AGENT_MOODS = [
  'idle',
  'queued',
  'thinking',
  'working',
  'waiting',
  'stuck',
  'merged',
  'asleep',
] as const;

export type AgentMood = (typeof AGENT_MOODS)[number];

export type AgentLook = {
  readonly shape: AgentShape;
  readonly color: string;
};

export const EYE_COLOR = '#ffffff';

type Point = readonly [x: number, y: number];

const CENTRE = 50;

const STAR_CENTRE = 53;

const fixed = (value: number): string => value.toFixed(2);

const towards = (from: Point, to: Point, distance: number): Point => {
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);

  return [
    from[0] + ((to[0] - from[0]) * distance) / length,
    from[1] + ((to[1] - from[1]) * distance) / length,
  ];
};

const petals = (radius: number, depth: number, count: number): string => {
  const steps = count * 8;
  const at = (step: number): Point => {
    const angle = (step * 2 * Math.PI) / steps;
    const reach = radius + depth * Math.cos(count * angle);

    return [CENTRE + reach * Math.sin(angle), CENTRE - reach * Math.cos(angle)];
  };
  const curves = Array.from({ length: steps }, (_, step) => {
    const [before, from, to, after] = [-1, 0, 1, 2].map((by) => at(step + by));

    return `C${[
      from[0] + (to[0] - before[0]) / 6,
      from[1] + (to[1] - before[1]) / 6,
      to[0] - (after[0] - from[0]) / 6,
      to[1] - (after[1] - from[1]) / 6,
      ...to,
    ]
      .map(fixed)
      .join(' ')}`;
  });

  return `M${at(0).map(fixed).join(' ')}${curves.join('')}Z`;
};

const rounded = (
  corners: readonly Point[],
  radii: readonly number[],
): string => {
  const sides = corners.map((corner, index) => {
    const radius = radii[index % radii.length];
    const before = corners[(index + corners.length - 1) % corners.length];
    const after = corners[(index + 1) % corners.length];
    const start = towards(corner, before, radius);
    const end = towards(corner, after, radius);

    return `${start.map(fixed).join(' ')}Q${[...corner, ...end].map(fixed).join(' ')}`;
  });

  return `M${sides.join('L')}Z`;
};

const starCorners = Array.from({ length: 10 }, (_, index): Point => {
  const reach = index % 2 === 0 ? 43 : 25;
  const angle = (index * Math.PI) / 5;

  return [
    CENTRE + reach * Math.sin(angle),
    STAR_CENTRE - reach * Math.cos(angle),
  ];
});

const defined = (
  id: AgentShape,
  path: string,
  eyes: Partial<AvatarDefinition['eyes']> = {},
): AvatarDefinition => {
  const result = validateAvatar({
    version: 1,
    id,
    name: id,
    body: { path },
    eyes: { x: CENTRE, y: CENTRE, spacing: 24, scale: 1.45, ...eyes },
  });

  if (!result.ok) {
    throw new Error(`The avatar shape "${id}" cannot be drawn.`);
  }

  return result.value;
};

export const SHAPE_DEFINITIONS: Record<AgentShape, AvatarDefinition> = {
  flower: defined('flower', petals(34.5, 4, 8)),
  diamond: defined(
    'diamond',
    rounded(
      [
        [50, 7],
        [93, 50],
        [50, 93],
        [7, 50],
      ],
      [17],
    ),
  ),
  square: defined(
    'square',
    rounded(
      [
        [16, 16],
        [84, 16],
        [84, 84],
        [16, 84],
      ],
      [22],
    ),
    { scale: 1.5 },
  ),
  clover: defined('clover', petals(32, 7, 4)),
  star: defined('star', rounded(starCorners, [9, 6]), {
    y: STAR_CENTRE,
    spacing: 22,
  }),
};

// The library rests an avatar a little turned. This much more faces it to the reader.
export const FACING = -BASE_YAW;

const TURN_SECONDS = 1.3;

const eased = (share: number): number =>
  share < 0.5 ? 4 * share ** 3 : 1 - (2 - 2 * share) ** 3 / 2;

export const MOOD_STATES: Record<AgentMood, AvatarStateDefinition> = {
  idle: { id: 'agent-idle', pose: (at) => at.rest() },
  queued: { id: 'agent-queued', pose: (at) => at.rest() },
  thinking: {
    id: 'agent-thinking',
    pose: (at) => ({
      ...at.rest(1.2),
      roll: -4 + 1.5 * at.wave(4),
      gazeX: 0.8 * at.wave(2.6),
      gazeY: -1,
    }),
  },
  working: {
    id: 'agent-working',
    pose: (at) => ({
      ...at.rest(0.7),
      // Never a quarter turn: edge on, every shape is the same bar.
      yaw: at.base.yaw + FACING + 0.6 + 0.1 * at.wave(2.1),
      pitch: 0.05,
      roll: 4 + 1.2 * at.wave(0.7),
      lift: -1.2 * Math.abs(at.wave(1.1)),
      gazeX: 0.4 * at.wave(1.3),
      gazeY: 0.8,
    }),
  },
  waiting: {
    id: 'agent-waiting',
    pose: (at) => ({
      ...at.base,
      yaw: at.base.yaw + FACING,
      pitch: 0.05,
      roll: 6 * at.wave(1.5),
      gazeX: 0,
      gazeY: 0,
    }),
  },
  stuck: {
    id: 'agent-stuck',
    pose: (at) => ({
      ...at.base,
      roll: 10 + at.wave(5),
      sx: 1.03,
      sy: 0.9,
      lift: 1,
      gazeX: -0.3,
      gazeY: 1,
      squintL: 0.35,
      squintR: 0.35,
    }),
  },
  merged: {
    id: 'agent-merged',
    // Someone who opens the page later sees it happy, not turning again.
    startAge: TURN_SECONDS,
    pose: (at) => {
      const share = Math.min(
        1,
        Math.max(0, (at.stateAge ?? TURN_SECONDS) / TURN_SECONDS),
      );
      const turning = !at.reducedMotion && share < 1;

      return {
        ...at.rest(1.2),
        yaw: at.base.yaw + (turning ? 2 * Math.PI * eased(share) : 0),
        lift: turning ? -9 * Math.sin(Math.PI * share) : 0,
        eyes: { arc: 1, slit: 0 },
      };
    },
  },
  asleep: {
    id: 'agent-asleep',
    pose: (at) => ({
      ...at.rest(1.8),
      roll: 7,
      sy: 0.94 + 0.015 * at.wave(4.5),
      pitch: 0.3,
      blink: 1,
      gazeX: 0,
      gazeY: 0,
    }),
  },
};

const within = (time: number, period: number): number =>
  ((time % period) + period) % period;

// Rises to 1 after `from`, stays, and is back at 0 by `to`.
const held = (at: number, from: number, to: number): number => {
  const share = Math.min(1, Math.max(0, Math.min(at - from, to - at) / 0.3));

  return share * share * (3 - 2 * share);
};

const breathing = (breath: number) => ({
  lift: -0.8 * (1 + breath),
  sx: 1 - 0.015 * breath,
  sy: 1 + 0.03 * breath,
});

const restingInAList: AvatarStateDefinition['pose'] = (at) => {
  const now = within(at.t, 10);
  const aside = held(now, 5, 6.6) - held(now, 2, 3.6);

  return {
    ...at.rest(1.4),
    yaw: at.base.yaw + FACING + 0.4 * aside,
    roll: 3 * aside,
    ...breathing(at.wave(4.5)),
    gazeX: aside,
    gazeY: 0,
  };
};

/**
 * The same moods for a list, slow and in one place: the eyes lead and the body
 * follows, so that a list beside what someone reads does not distract.
 */
export const SMALL_MOOD_STATES: Record<AgentMood, AvatarStateDefinition> = {
  idle: { id: 'agent-small-idle', pose: restingInAList },
  queued: { id: 'agent-small-queued', pose: restingInAList },
  thinking: {
    id: 'agent-small-thinking',
    pose: (at) => ({
      ...at.rest(1.4),
      yaw: at.base.yaw + FACING + 0.3 * at.wave(5),
      roll: -5 * at.wave(5),
      ...breathing(at.wave(4.5)),
      gazeX: 0.8 * at.wave(5),
      gazeY: -1,
    }),
  },
  working: {
    id: 'agent-small-working',
    pose: (at) => ({
      ...at.rest(1.2),
      yaw: at.base.yaw + FACING + 0.45 + 0.15 * at.wave(4.8),
      pitch: 0.05,
      roll: 2 + 3 * at.wave(2.4),
      ...breathing(at.wave(2.4)),
      // Back and forth, as over lines of text.
      gazeX: 0.8 * at.wave(2.4),
      gazeY: 0.7,
    }),
  },
  waiting: {
    id: 'agent-small-waiting',
    pose: (at) => ({
      ...at.rest(1.2),
      yaw: at.base.yaw + FACING,
      pitch: 0.05,
      roll: 7 * at.wave(3.6),
      ...breathing(at.wave(3.6)),
      gazeX: 0,
      gazeY: 0,
    }),
  },
  stuck: {
    id: 'agent-small-stuck',
    pose: (at) => ({
      ...at.base,
      yaw: at.base.yaw + FACING + 0.25 * at.wave(6),
      roll: 8,
      sx: 1.03,
      sy: 0.9,
      lift: 1,
      gazeX: 0.5 * at.wave(6),
      gazeY: 1,
      squintL: 0.35,
      squintR: 0.35,
    }),
  },
  merged: {
    id: 'agent-small-merged',
    pose: (at) => ({
      ...at.rest(1.4),
      yaw: at.base.yaw + FACING,
      roll: 5 * at.wave(4.5),
      ...breathing(at.wave(4.5)),
      eyes: { arc: 1, slit: 0 },
    }),
  },
  asleep: {
    id: 'agent-small-asleep',
    pose: (at) => {
      const breath = at.wave(5);

      return {
        ...at.base,
        roll: 6 + 1.5 * breath,
        sx: 1 - 0.03 * breath,
        sy: 0.94 + 0.05 * breath,
        pitch: 0.3,
        blink: 1,
        gazeX: 0,
        gazeY: 0,
      };
    },
  },
};

export const NOD_SECONDS = 1.1;

// One dip of the head, from 0 to 1 and back, `from` seconds after it started.
const dip = (age: number, from: number): number =>
  Math.sin(Math.PI * Math.min(1, Math.max(0, (age - from) / 0.35)));

// What every agent does when it gets work: looks at the reader and nods twice.
export const NOD_STATE: AvatarStateDefinition = {
  id: 'agent-nod',
  pose: (at) => {
    const age = at.stateAge ?? 0;
    const down = Math.max(dip(age, 0.25), dip(age, 0.65));

    return {
      ...at.base,
      yaw: at.base.yaw + FACING,
      pitch: 0.4 * down,
      lift: 4 * down,
      sy: 1 - 0.07 * down,
      gazeX: 0,
      gazeY: 0.5 * down,
    };
  },
};

// What every agent does when someone points at it: looks at them and smiles.
export const GREETING_STATE: AvatarStateDefinition = {
  id: 'agent-greeting',
  pose: (at) => ({
    ...at.base,
    yaw: at.base.yaw + FACING,
    pitch: 0,
    gazeX: 0,
    gazeY: 0,
    eyes: { arc: 1, slit: 0 },
  }),
};

// A value on a spring: it starts and stops gently, also when it turns around halfway.
type Spring = { readonly at: number; readonly speed: number };

const RESTING: Spring = { at: 0, speed: 0 };

const sprung = (
  { at, speed }: Spring,
  goal: number,
  stiffness: number,
  seconds: number,
): Spring => {
  const next =
    speed + (stiffness ** 2 * (goal - at) - 2 * stiffness * speed) * seconds;

  return { at: at + next * seconds, speed: next };
};

export type Attention = {
  // Where it looks: -1 to 1, right and down.
  readonly x: Spring;
  readonly y: Spring;
  // How much it looks there instead of doing what its mood says, 0 to 1.
  readonly looking: Spring;
  // How much it smiles after a click, 0 to 1.
  readonly smiling: Spring;
};

export const NO_ATTENTION: Attention = {
  x: RESTING,
  y: RESTING,
  looking: RESTING,
  smiling: RESTING,
};

// How fast each spring is. It lets go more slowly than it takes notice.
const TURNS = 9;
const NOTICES_AT = 5;
const LETS_GO_AT = 2.8;
const SMILES_AT = 14;
const STOPS_SMILING_AT = 5;

const LONGEST_STEP = 0.05;

export const nextAttention = (
  last: Attention,
  target: { readonly x: number; readonly y: number } | null,
  poked: boolean,
  elapsed: number,
): Attention => {
  const seconds = Math.min(LONGEST_STEP, Math.max(0, elapsed));
  // It keeps looking at the last place while it lets go.
  const goal = target ?? { x: last.x.at, y: last.y.at };

  return {
    x: sprung(last.x, goal.x, TURNS, seconds),
    y: sprung(last.y, goal.y, TURNS, seconds),
    looking: target
      ? sprung(last.looking, 1, NOTICES_AT, seconds)
      : sprung(last.looking, 0, LETS_GO_AT, seconds),
    smiling: poked
      ? sprung(last.smiling, 1, SMILES_AT, seconds)
      : sprung(last.smiling, 0, STOPS_SMILING_AT, seconds),
  };
};

const mixed = (from: Pose, to: Pose, share: number): Pose => {
  const mix = (a: number, b: number) => a + (b - a) * share;

  return {
    ...from,
    yaw: mix(from.yaw, to.yaw),
    pitch: mix(from.pitch, to.pitch),
    roll: mix(from.roll, to.roll),
    lift: mix(from.lift, to.lift),
    sx: mix(from.sx, to.sx),
    sy: mix(from.sy, to.sy),
    gazeX: mix(from.gazeX, to.gazeX),
    gazeY: mix(from.gazeY, to.gazeY),
    blink: mix(from.blink, to.blink),
    squintL: mix(from.squintL, to.squintL),
    squintR: mix(from.squintR, to.squintR),
    eyes: {
      arc: mix(from.eyes.arc, to.eyes.arc),
      slit: mix(from.eyes.slit, to.eyes.slit),
    },
  };
};

/**
 * A mood that gives way to who is there. It stays the same state, so taking
 * notice and letting go is one movement and never a switch.
 */
export const attentive = (
  mood: AvatarStateDefinition,
  attention: () => Attention,
): AvatarStateDefinition => ({
  ...mood,
  pose: (at) => {
    const { x, y, looking, smiling } = attention();
    const usual = { ...at.base, ...mood.pose(at) };

    if (looking.at < 0.001 && smiling.at < 0.001) {
      return usual;
    }

    const turned = {
      ...at.base,
      ...at.rest(1.2),
      yaw: at.base.yaw + FACING + 0.72 * x.at,
      pitch: 0.1 - 0.53 * y.at,
      roll: 7 * x.at,
      gazeX: 0.7 * x.at,
      gazeY: 0.7 * y.at,
    };
    const smile = { ...at.base, ...GREETING_STATE.pose(at) };

    return mixed(mixed(usual, turned, looking.at), smile, smiling.at);
  },
});

// How long an agent smiles after a click.
export const POKE_SECONDS = 1;

// How flat a click presses an agent, by the seconds since: down, then it springs back.
export const squashAfter = (seconds: number): number =>
  0.32 * Math.exp(-5 * seconds) * Math.sin((2 * Math.PI * seconds) / 0.4);

type Box = {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
};

// How far from its middle an agent notices the cursor, in widths of the agent.
const NOTICES = 2.5;

// It lets go a little later than it notices, so at the edge it does not flicker.
const LETS_GO = 3;

export const noticesCursor = (
  cursor: { readonly x: number; readonly y: number },
  { left, top, width, height }: Box,
  already: boolean,
): boolean =>
  Math.hypot(cursor.x - left - width / 2, cursor.y - top - height / 2) <=
  width * (already ? LETS_GO : NOTICES);
