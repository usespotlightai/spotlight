import {
  type AvatarDefinition,
  type AvatarFrame,
  type AvatarStateDefinition,
  avatarFrame,
  computePose,
  createAnimator,
  type EyeMark,
} from 'open-bot-avatar';
import {
  prefersReducedMotion,
  requestFrame,
  subscribeFrames,
} from 'open-bot-avatar/dom';

type AvatarOptions = {
  readonly definition: AvatarDefinition;
  readonly color: string;
  readonly eyeColor: string;
  readonly state: AvatarStateDefinition;
  // One picture that does not move.
  readonly still: boolean;
};

export type MountedAvatar = {
  readonly update: (options: AvatarOptions) => void;
  readonly destroy: () => void;
};

// The library's eyes are narrower, and it has no setting for that.
const EYE_WIDTH = 1.22;

const FRAME_SECONDS = 1 / 30;

// A frame is 100 units wide, and a hop or a turn reaches past it.
const VIEW = 100;
const ROOM = 25;
const FULL = VIEW + 2 * ROOM;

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
): void => {
  const { width } = ctx.canvas;
  const scale = width / FULL;
  const paths = new Map(frame.paths.map((path) => [path.id, path]));

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, width, width);
  ctx.lineCap = 'round';

  for (const shape of frame.shapes) {
    ctx.setTransform(scale, 0, 0, scale, ROOM * scale, ROOM * scale);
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

  host.style.position = 'relative';
  canvas.style.cssText = `position:absolute;pointer-events:none;max-width:none;left:${-ROOM}%;top:${-ROOM}%;width:${FULL}%;height:${FULL}%`;
  host.replaceChildren(canvas);

  const redraw = () => {
    stale = true;
    requestFrame();
  };

  const draw = (time: number): boolean | number => {
    const pixels = Math.ceil((size * window.devicePixelRatio * FULL) / VIEW);
    const resized = canvas.width !== pixels;

    if (pixels === 0 || ((options.still || !visible) && !stale && !resized)) {
      return false;
    }

    if (resized) {
      canvas.width = pixels;
      canvas.height = pixels;
    }

    stale = false;

    const reducedMotion = options.still || prefersReducedMotion();
    const { definition, color, eyeColor, state } = options;
    const { gaze, motionBlend, stateAge, moving } = animator.step({
      now: performance.now(),
      state,
      target: null,
      reducedMotion,
    });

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

  resizes.observe(host);
  sightings.observe(host);

  return {
    update: (next) => {
      options = next;
      redraw();
    },
    destroy: () => {
      unsubscribe();
      resizes.disconnect();
      sightings.disconnect();
      canvas.remove();
    },
  };
};
