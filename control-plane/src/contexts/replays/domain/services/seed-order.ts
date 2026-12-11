import { MIN_PAIRED_TASKS } from '@replays/domain/services/gain-estimate';
import type { HeldOutSplit } from '@replays/domain/value-objects/held-out-split.vo';
import type { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

interface OrderTiers {
  readonly pattern: readonly TaskId[];
  readonly needed: readonly TaskId[];
  readonly surplus: readonly TaskId[];
}

const orderTiersOf = (
  split: Pick<HeldOutSplit, 'searched' | 'heldOut'>,
  aim: Pick<PatternAim, 'isPatternTask'> | null,
): OrderTiers => {
  const isPattern = (task: TaskId): boolean =>
    aim?.isPatternTask(task) ?? false;
  const searched = split.searched.map((each) => each.taskId);
  const heldOut = split.heldOut.map((each) => each.taskId);
  const patternSearched = searched.filter(isPattern);
  const others = searched.filter((each) => !isPattern(each));
  const compared = Math.max(0, MIN_PAIRED_TASKS - patternSearched.length);

  return {
    pattern: [...patternSearched, ...heldOut.filter(isPattern)],
    needed: [
      ...others.slice(0, compared),
      ...heldOut.filter((each) => !isPattern(each)),
    ],
    surplus: others.slice(compared),
  };
};

// What a cut seed must still pair, first to last (R10-37).
export const replayOrderOf = (
  split: Pick<HeldOutSplit, 'searched' | 'heldOut'>,
  aim: Pick<PatternAim, 'isPatternTask'> | null,
): readonly TaskId[] => {
  const { pattern, needed, surplus } = orderTiersOf(split, aim);

  return [...pattern, ...needed, ...surplus];
};

// A calibrating seed replays its calibration's scarcer side right after the pattern's tasks, so its ceiling cuts the side its reading has more of (R10-22); the rest keep the replay order.
export const calibratingSeedOrderOf = (
  split: Pick<HeldOutSplit, 'searched' | 'heldOut'>,
  aim: Pick<PatternAim, 'isPatternTask'> | null,
  calibrationOrder: readonly TaskId[],
): readonly TaskId[] => {
  const { pattern } = orderTiersOf(split, aim);
  const order = replayOrderOf(split, aim);
  const early = new Set(calibrationOrder.map((each) => each.value));
  const rest = order.slice(pattern.length);
  const splitTasks = new Set(order.map((each) => each.value));

  return [
    ...pattern,
    ...rest.filter((each) => early.has(each.value)),
    // Proposing for a canary, the pattern's tasks are outside the split: they read on the calibration's side too, after the split's scarcer side. Any other split covers the whole set, so this adds none.
    ...calibrationOrder.filter((each) => !splitTasks.has(each.value)),
    ...rest.filter((each) => !early.has(each.value)),
  ];
};
