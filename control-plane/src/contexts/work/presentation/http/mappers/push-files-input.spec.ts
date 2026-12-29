import { BadRequestException } from '@nestjs/common';
import {
  pushedRefsInput,
  pushFilesInput,
} from '@work/presentation/http/mappers/push-files-input';
import { describe, expect, it } from 'vitest';

const REF = {
  ref: 'refs/heads/fix/queue',
  from: 'a'.repeat(40),
  to: 'b'.repeat(40),
  keepsCommits: true,
};
const PUSH = { ...REF, files: ['db/1.sql'], adds: true, complete: true };

const NO_ENTRIES = [undefined, null, 'x', [], {}];
const NO_LIST = [undefined, null, 'x', {}, [null], ['x'], [[]], [{}]];

describe('pushedRefsInput', () => {
  it('takes the refs of a push, and none', () => {
    expect(pushedRefsInput({ updates: [REF] })).toEqual([REF]);
    expect(pushedRefsInput({ updates: [] })).toEqual([]);
  });

  it.each([
    ...NO_ENTRIES,
    ...NO_LIST.map((updates) => ({ updates })),
    { updates: [REF, { ...REF, ref: undefined }] },
    { updates: [{ ...REF, from: null }] },
    { updates: [{ ...REF, to: 7 }] },
    { updates: [{ ...REF, keepsCommits: 'true' }] },
  ])('refuses %j', (body) => {
    expect(() => pushedRefsInput(body)).toThrow(BadRequestException);
  });
});

describe('pushFilesInput', () => {
  it('takes the files of a push, and none', () => {
    expect(pushFilesInput({ pushes: [PUSH] })).toEqual([PUSH]);
    expect(pushFilesInput({ pushes: [{ ...PUSH, files: [] }] })).toEqual([
      { ...PUSH, files: [] },
    ]);
  });

  it.each([
    ...NO_ENTRIES,
    ...NO_LIST.map((pushes) => ({ pushes })),
    ...[undefined, null, 'db/1.sql', {}, [1, null], ['a.ts', 1]].map(
      (files) => ({ pushes: [{ ...PUSH, files }] }),
    ),
    { pushes: [{ ...PUSH, ref: 1 }] },
    { pushes: [{ ...PUSH, adds: undefined }] },
    { pushes: [{ ...PUSH, complete: 'false' }] },
  ])('refuses %j', (body) => {
    expect(() => pushFilesInput(body)).toThrow(BadRequestException);
  });
});
