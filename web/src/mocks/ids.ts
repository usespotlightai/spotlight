import { perWorld } from '@/mocks/world';

const created = perWorld(() => ({ count: 0 }));

export const nextId = (prefix: string): string => {
  const counter = created();
  counter.count += 1;
  return `${prefix}_created_${counter.count}`;
};
