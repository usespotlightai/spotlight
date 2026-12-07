/**
 * The reference question the judge asks of a replay: whether it does what the accepted change did, or, where the
 * accepted run changed no file, only whether it hands the task to the same place.
 */
export const REFERENCE_QUESTIONS = ['change', 'handover'] as const;

export type ReferenceQuestion = (typeof REFERENCE_QUESTIONS)[number];
