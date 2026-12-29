import {
  dependsOnChangedPaths,
  readsChangedPaths,
} from '@integrations/domain/services/changed-path-reads';
import { describe, expect, it } from 'vitest';

describe('readsChangedPaths', () => {
  it.each([
    "event.changed.exists(path, path.startsWith('db/'))",
    "event . changed.exists(path, path == 'a')",
    "event['changed'].size() > 0",
    'event["cha" + "nged"].size() > 0',
    'has(event.changed)',
    '[event].exists(each, each.title == "x")',
    'size(event) > 3',
  ])('sees that %s may read them', (when) => {
    expect(readsChangedPaths(when)).toBe(true);
  });

  it.each([
    "event.title.startsWith('fix')",
    "event.repository == 'acme/api' && task.line == 'delivery'",
    'event.changedComplete',
  ])('sees that %s does not', (when) => {
    expect(readsChangedPaths(when)).toBe(false);
  });
});

describe('dependsOnChangedPaths', () => {
  it('counts the question whether the paths are all, too', () => {
    expect(dependsOnChangedPaths('event.changedComplete')).toBe(true);
    expect(dependsOnChangedPaths('event.changed.size() > 0')).toBe(true);
    expect(dependsOnChangedPaths("event.pullRequest == ''")).toBe(false);
  });
});
