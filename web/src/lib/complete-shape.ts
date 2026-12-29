const COMPLETE_SHAPE_KEY = 'spotlight:complete-shape';

// The shape of the last saved data that a whole round of loading ahead filled.
export const completeShape = (): string | null => {
  try {
    return localStorage.getItem(COMPLETE_SHAPE_KEY);
  } catch {
    return null;
  }
};

export const keepCompleteShape = (shape: string): void => {
  try {
    localStorage.setItem(COMPLETE_SHAPE_KEY, shape);
  } catch {
    return;
  }
};

export const forgetCompleteShape = (): void => {
  try {
    localStorage.removeItem(COMPLETE_SHAPE_KEY);
  } catch {
    return;
  }
};
