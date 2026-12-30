import {
  type AvatarDefinition,
  type AvatarFrame,
  type AvatarStateDefinition,
  avatarFrame,
  computePose,
  createAnimator,
  type EyeMark,
  pointerGaze,
} from 'open-bot-avatar';
import {
  type Pointer,
  prefersReducedMotion,
  requestFrame,
  subscribeFrames,
  trackPointer,
} from 'open-bot-avatar/dom';

import {
  attentive,
  nextAttention,
  NO_ATTENTION,
  noticesCursor,
  POKE_SECONDS,
  squashAfter,
} from '@/lib/agent-avatar';
import {
  type AgentMove,
  type Moves,
  offsetAt,
  startMove,
  withMoves,
} from '@/lib/agent-moves';

type AvatarOptions = {
  readonly definition: AvatarDefinition;
  readonly color: string;
  readonly eyeColor: string;
  readonly state: AvatarStateDefinition;
  // One picture that does not move, but eases into another state.
  readonly still: boolean;
  // Looks at the cursor when it is close.
  readonly follows: boolean;
  // Gives way when someone clicks it.
  readonly pokeable: boolean;
};

export type MountedAvatar = {
  readonly update: (options: AvatarOptions) => void;
  // Plays one movement on top of the state.
  readonly play: (move: AgentMove) => void;
  readonly destroy: () => void;
};

// The library's eyes are narrower, and it has no setting for that.
const EYE_WIDTH = 1.22;

const FRAME_SECONDS = 1 / 30;

const NO_MOVES: Moves = new Map();

// A frame is 100 units wide, and a hop or a turn reaches past it.
const VIEW = 100;
const ROOM = 25;
const FULL = VIEW + 2 * ROOM;

// Where an agent stands, so that a click presses it down and not together.
const GROUND = 88;

// The library looks fully only at a cursor that is far away.
const KEEN = 1.7;

const cachedPaths = new Map<string, Path2D>();

const pathOf = (d: string): Path2D => {
  const known = cachedPaths.get(d);

  if (known) {
    return known;
  }

  if (cachedPaths.size >= 1024) {
    cachedPaths.clear();
  }

  const path = new Path2D(d);
  cachedPaths.set(d, path);

  return path;
};

const paintMark = (
  ctx: CanvasRenderingContext2D,
  mark: EyeMark,
  x: number,
  wider: number,
): void => {
  if (mark.shape === 'pill') {
    const width = mark.width * wider;

    ctx.beginPath();
    ctx.roundRect(
      x - width / 2,
      mark.y,
      width,
      mark.height,
      Math.min(width, mark.height) / 2,
    );
    ctx.fill();
    return;
  }

  ctx.translate(x, 0);
  ctx.scale(wider, 1);
  ctx.translate(-x, 0);

  if (mark.shape === 'arc') {
    ctx.lineWidth = mark.strokeWidth;
    ctx.stroke(pathOf(mark.d));
  } else {
    ctx.fill(pathOf(mark.d));
  }
};

const paint = (
  ctx: CanvasRenderingContext2D,
  frame: AvatarFrame,
  { eyes }: AvatarDefinition,
  wider: number,
  squash: number,
): void => {
  const { width } = ctx.canvas;
  const scale = width / FULL;
  const paths = new Map(frame.paths.map((path) => [path.id, path]));

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, width, width);
  ctx.lineCap = 'round';

  for (const shape of frame.shapes) {
    ctx.setTransform(scale, 0, 0, scale, ROOM * scale, ROOM * scale);
    ctx.translate(VIEW / 2, GROUND);
    ctx.scale(1 + 0.7 * squash, 1 - squash);
    ctx.translate(-VIEW / 2, -GROUND);
    ctx.transform(...frame.root);
    ctx.transform(...shape.matrix);

    if (shape.kind === 'slice') {
      const path = paths.get(shape.path);

      if (path) {
        ctx.fillStyle = frame.color;
        ctx.fill(pathOf(path.d), path.evenOdd ? 'evenodd' : 'nonzero');
      }
    } else if (shape.kind === 'eye') {
      const side = shape.key === 'eye-0' ? -1 : 1;
      const gaze = frame.surface.eyes[side === -1 ? 0 : 1];
      const x = eyes.x + (side * eyes.spacing) / 2 + gaze.dx;

      ctx.fillStyle = frame.ink;
      ctx.strokeStyle = frame.ink;
      paintMark(ctx, shape.mark, x, wider);
    }
  }
};

export const mountAvatar = (
  host: HTMLElement,
  initial: AvatarOptions,
): MountedAvatar | null => {
  // Not in jsdom, where unit tests run.
  if (typeof Path2D === 'undefined') {
    return null;
  }

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');

  if (!ctx) {
    return null;
  }

  const animator = createAnimator();
  let options = initial;
  let size = 0;
  let visible = true;
  let stale = true;
  let easing = false;
  let attending = false;
  let attention = NO_ATTENTION;
  let drawnAt: number | null = null;
  let pokedAt: number | null = null;
  let moves = NO_MOVES;
  let offset = offsetAt(NO_MOVES, 0);
  let releasePointer: (() => void) | null = null;

  host.style.position = 'relative';
  canvas.style.cssText = `position:absolute;pointer-events:none;max-width:none;left:${-ROOM}%;top:${-ROOM}%;width:${FULL}%;height:${FULL}%`;
  host.replaceChildren(canvas);

  const redraw = () => {
    stale = true;
    requestFrame();
  };

  const track = () => {
    const follows = options.follows && !prefersReducedMotion();

    if (follows && !releasePointer) {
      releasePointer = trackPointer();
    } else if (!follows) {
      releasePointer?.();
      releasePointer = null;
    }
  };

  const poke = () => {
    if (!options.pokeable || prefersReducedMotion()) {
      return;
    }

    pokedAt = performance.now();
    redraw();
  };

  const lookTarget = (cursor: Pointer | null, reducedMotion: boolean) => {
    if (!options.follows || reducedMotion || !cursor) {
      attending = false;
      return null;
    }

    const box = host.getBoundingClientRect();
    attending = noticesCursor(cursor, box, attending);

    const { eyes } = options.definition;

    if (!attending) {
      return null;
    }

    const { x, y } = pointerGaze(cursor, box, {
      x: eyes.x / VIEW,
      y: eyes.y / VIEW,
    });

    return {
      x: Math.min(1, Math.max(-1, x * KEEN)),
      y: Math.min(1, Math.max(-1, y * KEEN)),
    };
  };

  const draw = (time: number, cursor: Pointer | null): boolean | number => {
    const pixels = Math.ceil((size * window.devicePixelRatio * FULL) / VIEW);
    const resized = canvas.width !== pixels;

    if (
      pixels === 0 ||
      ((options.still || !visible) && !stale && !resized && !easing)
    ) {
      return false;
    }

    if (resized) {
      canvas.width = pixels;
      canvas.height = pixels;
    }

    stale = false;
    // Someone can turn motion on or off while the page is open.
    track();

    const reducedMotion = options.still || prefersReducedMotion();
    const { definition, color, eyeColor } = options;
    const now = performance.now();
    const target = lookTarget(cursor, reducedMotion);

    const sincePoke = pokedAt === null ? Infinity : (now - pokedAt) / 1000;
    const smiles = !reducedMotion && sincePoke < POKE_SECONDS;

    attention = reducedMotion
      ? NO_ATTENTION
      : nextAttention(
          attention,
          target,
          smiles,
          (now - (drawnAt ?? now)) / 1000,
        );
    drawnAt = now;

    // Read when it is drawn, so the state it eases out of moves too.
    offset = offsetAt(reducedMotion ? NO_MOVES : moves, now / 1000);
    const state = withMoves(
      attentive(options.state, () => attention),
      () => offset,
    );
    const { gaze, motionBlend, stateAge, moving } = animator.step({
      now,
      state,
      target: null,
      reducedMotion: prefersReducedMotion(),
    });
    easing = visible && moving;

    const moment = {
      state,
      stateAge,
      gaze,
      time: options.still ? 0 : time,
      reducedMotion,
    };
    const pose = computePose({ ...moment, seed: 0, blend: motionBlend });

    paint(
      ctx,
      avatarFrame(definition, { ...moment, color, eyeColor, motionBlend }),
      definition,
      // Smiling eyes are wide enough as they are.
      1 + (EYE_WIDTH - 1) * (1 - pose.eyes.arc),
      smiles ? squashAfter(sincePoke) : 0,
    );

    return visible && (!reducedMotion || moving) ? FRAME_SECONDS : false;
  };

  const resizes = new ResizeObserver(([entry]) => {
    size = entry.contentRect.width;
    redraw();
  });
  const sightings = new IntersectionObserver(
    (entries) => {
      visible = entries.at(-1)?.isIntersecting ?? true;
      redraw();
    },
    { rootMargin: '100px' },
  );
  const unsubscribe = subscribeFrames({ draw });

  track();
  host.addEventListener('pointerdown', poke);
  resizes.observe(host);
  sightings.observe(host);

  return {
    update: (next) => {
      options = next;
      track();
      redraw();
    },
    play: (move) => {
      moves = startMove(moves, move, performance.now() / 1000);
      redraw();
    },
    destroy: () => {
      unsubscribe();
      releasePointer?.();
      host.removeEventListener('pointerdown', poke);
      resizes.disconnect();
      sightings.disconnect();
      canvas.remove();
    },
  };
};
