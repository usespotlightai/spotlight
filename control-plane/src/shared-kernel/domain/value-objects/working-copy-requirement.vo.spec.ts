import { InvalidRunnerPlacementError } from '@shared-kernel/domain/exceptions/invalid-runner-placement.error';
import { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';
import { describe, expect, it } from 'vitest';

const pandoEu = WorkingCopyStoreName.of('pando-eu');
const pandoUs = WorkingCopyStoreName.of('pando-us');

describe('WorkingCopyRequirement', () => {
  it('is met by every runner when it asks for any store', () => {
    expect(WorkingCopyRequirement.any().isMetBy(null)).toBe(true);
    expect(WorkingCopyRequirement.any().isMetBy(pandoEu)).toBe(true);
  });

  it('is met only by a runner that keeps no store when it asks for Spotlight’s archives', () => {
    expect(WorkingCopyRequirement.spotlight().isMetBy(null)).toBe(true);
    expect(WorkingCopyRequirement.spotlight().isMetBy(pandoEu)).toBe(false);
  });

  it('is met only by a runner that keeps the store it names', () => {
    const eu = WorkingCopyRequirement.in(pandoEu);

    expect(eu.isMetBy(pandoEu)).toBe(true);
    expect(eu.isMetBy(pandoUs)).toBe(false);
    expect(eu.isMetBy(null)).toBe(false);
  });

  it('asks for Spotlight’s archives when it is kept in no store', () => {
    expect(
      WorkingCopyRequirement.keptIn(null).equals(
        WorkingCopyRequirement.spotlight(),
      ),
    ).toBe(true);
    expect(
      WorkingCopyRequirement.keptIn(pandoEu).equals(
        WorkingCopyRequirement.in(pandoEu),
      ),
    ).toBe(true);
  });

  it('asks for any store when a line names none, and for the one it names', () => {
    expect(WorkingCopyRequirement.namedBy(null).isAny).toBe(true);
    expect(
      WorkingCopyRequirement.namedBy(pandoEu).equals(
        WorkingCopyRequirement.in(pandoEu),
      ),
    ).toBe(true);
  });

  it('keeps the working copies of a line that names no store where the workspace keeps them, and asks the workspace only then', () => {
    const workspace = WorkingCopyRequirement.in(pandoUs);
    let asked = 0;
    const ofWorkspace = () => {
      asked += 1;

      return workspace;
    };

    expect(
      WorkingCopyRequirement.ofLine(null, ofWorkspace).equals(workspace),
    ).toBe(true);
    expect(
      WorkingCopyRequirement.ofLine(pandoEu, ofWorkspace).equals(
        WorkingCopyRequirement.in(pandoEu),
      ),
    ).toBe(true);
    expect(asked).toBe(1);
  });

  it('agrees on the one place every requirement names, anywhere when none names one, and on none when two differ', () => {
    const eu = WorkingCopyRequirement.in(pandoEu);
    const any = WorkingCopyRequirement.any();

    expect(WorkingCopyRequirement.agreed([any, eu, eu])?.equals(eu)).toBe(true);
    expect(WorkingCopyRequirement.agreed([any, any])?.isAny).toBe(true);
    expect(WorkingCopyRequirement.agreed([])?.isAny).toBe(true);
    expect(
      WorkingCopyRequirement.agreed([eu, WorkingCopyRequirement.spotlight()]),
    ).toBeNull();
    expect(
      WorkingCopyRequirement.agreed([eu, WorkingCopyRequirement.in(pandoUs)]),
    ).toBeNull();
  });

  it('asks work on no line for the workspace’s store only when it keeps a working copy', () => {
    const pando = WorkingCopyRequirement.in(
      WorkingCopyStoreName.of('pando-eu'),
    );

    expect(
      WorkingCopyRequirement.ofWorkOnNoLine(true, pando).toParts(),
    ).toEqual({ kind: 'store', store: 'pando-eu' });
    expect(WorkingCopyRequirement.ofWorkOnNoLine(false, pando).isAny).toBe(
      true,
    );
  });

  it('parses only a stored kind that agrees with its store', () => {
    expect(
      WorkingCopyRequirement.parse('store', 'pando-eu').equals(
        WorkingCopyRequirement.in(pandoEu),
      ),
    ).toBe(true);
    expect(() => WorkingCopyRequirement.parse('store', null)).toThrow(
      InvalidRunnerPlacementError,
    );
    expect(() => WorkingCopyRequirement.parse('any', 'pando-eu')).toThrow(
      InvalidRunnerPlacementError,
    );
  });
});
