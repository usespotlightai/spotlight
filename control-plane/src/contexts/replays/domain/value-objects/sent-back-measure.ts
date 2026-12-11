// What a calibration's sent-back side read: the work people sent back as they received it, or, on readings from before R11-P3-18, replays of it. A replay starts from the original's base and repeats an omission only by chance, so it cannot show whether the judge fails what people sent back.
export const SENT_BACK_MEASURES = ['own-work', 'replays'] as const;

export type SentBackMeasure = (typeof SENT_BACK_MEASURES)[number];
