import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import {
  lifecycleWritesIn,
  lifecycleWriteViolations,
} from './lifecycle-writes';
import { described } from './violation';

const PATH = 'contexts/work/domain/aggregates/fixture.aggregate.ts';
const LIFECYCLE = `import { DOOR_LIFECYCLE } from '@work/domain/lifecycles/door.lifecycle';`;

const writesIn = (path: string, source: string): string[] =>
  lifecycleWritesIn({
    path,
    tree: ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true),
  }).map((violation) => violation.key.replace(/^[^:]+: /, ''));

describe('lifecycle writes', () => {
  it('lets a model write its state through its lifecycle', () => {
    expect(
      writesIn(
        PATH,
        `${LIFECYCLE} this.with({ state: DOOR_LIFECYCLE.next('open', this.state) });`,
      ),
    ).toEqual([]);
  });

  it('finds a literal state, status or progress kind written past the lifecycle', () => {
    expect(
      writesIn(
        PATH,
        `${LIFECYCLE}
          this.with({ state: 'open' });
          next.with({ status: 'closed', at });
          this.with({ progress: { kind: 'done', at } });`,
      ),
    ).toEqual([
      "writes state: 'open' past its lifecycle",
      "writes status: 'closed' past its lifecycle",
      "writes kind: 'done' past its lifecycle",
    ]);
  });

  it('finds a literal state written by a model with no lifecycle', () => {
    expect(writesIn(PATH, `this.with({ state: 'open' });`)).toEqual([
      "writes state: 'open' past its lifecycle",
    ]);
  });

  it('finds a literal state built into a new copy by an instance method', () => {
    expect(
      writesIn(
        PATH,
        `class Door {
          open() { return new Door({ ...this.props, state: 'open' }); }
          static create() { return new Door({ state: 'closed' }); }
          constructor() { this.copy = new Door({ state: 'closed' }); }
        }`,
      ),
    ).toEqual(["writes state: 'open' past its lifecycle"]);
  });

  it('leaves a view built outside with()', () => {
    expect(
      writesIn(PATH, `${LIFECYCLE} return { kind: 'answered', response };`),
    ).toEqual([]);
  });

  it('finds no write past a lifecycle in the code base', () => {
    expect(described(lifecycleWriteViolations())).toEqual([]);
  });
});
