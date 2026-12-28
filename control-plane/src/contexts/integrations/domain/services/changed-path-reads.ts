const NAMES_CHANGED = /\bchanged\b/;

// The event as a whole, or a field of it by another way than its name.
const READS_EVENT_WHOLE = /\bevent\b(?!\s*\.\s*[A-Za-z_])/;

/** Whether an expression may read the changed paths of its event. One that only looks as if it did counts too: then a hook is asked once too often, and never once too little. */
export const readsChangedPaths = (expression: string): boolean =>
  NAMES_CHANGED.test(expression) || READS_EVENT_WHOLE.test(expression);
