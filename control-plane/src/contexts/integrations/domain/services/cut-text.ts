const within = (text: string, size: number): string => {
  let length = 0;

  for (const point of text) {
    if (length + point.length > size) {
      break;
    }

    length += point.length;
  }

  return text.slice(0, length);
};

export const cutText = (text: string, limit: number): string => {
  if (text.length <= limit) {
    return text;
  }

  const note = `\n\n(Cut to fit ${limit} characters.)`;

  return note.length > limit
    ? within(text, limit)
    : `${within(text, limit - note.length).trimEnd()}${note}`;
};
