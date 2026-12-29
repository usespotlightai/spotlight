const NAMES_CHANGED = /\bchanged\b/;

// The event as a whole, or a field of it by another way than its name.
const READS_EVENT_WHOLE = /\bevent\b(?!\s*\.\s*[A-Za-z_])/;

const NAMES_COMPLETE = /\bchangedComplete\b/;

/** Whether an expression may read the changed paths of its event. One that only looks as if it did counts too: then a hook is asked once too often, and never once too little. */
export const readsChangedPaths = (expression: string): boolean =>
  NAMES_CHANGED.test(expression) || READS_EVENT_WHOLE.test(expression);

/** Whether an expression may say something else once every path is named: it reads the paths, or whether they are all. */
export const dependsOnChangedPaths = (expression: string): boolean =>
  readsChangedPaths(expression) || NAMES_COMPLETE.test(expression);
