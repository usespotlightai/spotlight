import { nonEmpty } from '@shared-kernel/domain/non-empty';

export const wholeOf = (text: string | null): string | null => {
  const trimmed = text?.trim();

  return nonEmpty(trimmed) ? trimmed : null;
};

// Whether the excerpt of this length cuts the text short, so it ends in ….
export const exceeds = (text: string | null, length: number): boolean =>
  Array.from(wholeOf(text) ?? '').length > length;

export const excerptOf = (
  text: string | null,
  length: number,
): string | null => {
  const whole = wholeOf(text);

  if (whole === null) {
    return null;
  }

  return exceeds(whole, length)
    ? `${Array.from(whole).slice(0, length).join('')}…`
    : whole;
};
