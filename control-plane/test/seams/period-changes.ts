// How a number moved since the period before, as each oracle owes it.
//
//   changeOf(3, 2, 'up')  // → up by a half, which is good
interface Change {
  readonly unit: 'percent';
  readonly by: number | null;
  readonly fromZero: boolean;
  readonly direction: 'up' | 'down' | 'same';
  readonly tone: 'good' | 'bad' | 'flat';
}

export const changeOf = (
  now: number,
  before: number,
  better: 'up' | 'neither',
): Change => {
  if (now === before) {
    return {
      unit: 'percent',
      by: 0,
      fromZero: false,
      direction: 'same',
      tone: 'flat',
    };
  }

  return {
    unit: 'percent',
    by: before === 0 ? null : (now - before) / before,
    fromZero: before === 0,
    direction: now > before ? 'up' : 'down',
    tone: better === 'neither' ? 'flat' : now > before ? 'good' : 'bad',
  };
};
