export const spokenDuration = (ms: number): string => {
  const minutes = ms / 60_000;
  const [count, unit] =
    minutes % 60 === 0 ? [minutes / 60, 'hour'] : [minutes, 'minute'];

  return `${count} ${unit}${count === 1 ? '' : 's'}`;
};
