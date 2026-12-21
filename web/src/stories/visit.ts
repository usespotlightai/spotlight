import type { Location } from 'react-router';

type Where = string | Partial<Location>;

type Visit = {
  readonly story: string;
  readonly start: string;
  readonly moved: string | null;
};

let visit: Visit | null = null;

export const resumed = (story: string, where: Where): Where => {
  const start = JSON.stringify(where);

  if (visit?.story !== story || visit.start !== start) {
    visit = { story, start, moved: null };
  }

  return visit.moved ?? where;
};

export const movedTo = (path: string): void => {
  if (visit) {
    visit = { ...visit, moved: path };
  }
};
