import { BaseOrderRefusedError } from '@runs/domain/exceptions/base-order-refused.error';
import { BaseOrder } from '@runs/domain/value-objects/base-order.vo';
import { WarmFingerprint } from '@runs/domain/value-objects/warm-fingerprint.vo';
import { checkoutOf } from '@runs/domain/value-objects/warm-line.fake-spec';
import type { WarmLine } from '@runs/domain/value-objects/warm-line.vo';
import { InvalidIdentifierError } from '@shared-kernel/domain/exceptions/invalid-identifier.error';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { TeamAddress } from '@shared-kernel/domain/value-objects/team-address.vo';
import { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const ADDRESS = TeamAddress.parse('acme/delivery');

const STORE = WorkingCopyStoreName.of('s3://team-a');

const lineIn = (
  store: string,
  checkouts = [checkoutOf('widgets', 'npm ci')],
): WarmLine => ({
  id: LineId.of('line_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  checkouts,
  placement: RunnerPlacement.of([]).keeping(
    WorkingCopyRequirement.in(WorkingCopyStoreName.of(store)),
  ),
  warmSandboxes: 0,
});

const order = (input: {
  line?: WarmLine;
  kept?: WorkingCopyStoreName | null;
  name?: string;
  from?: string | null;
}) =>
  BaseOrder.of({
    address: ADDRESS,
    line: input.line ?? lineIn('s3://team-a'),
    kept: input.kept === undefined ? STORE : input.kept,
    name: input.name ?? 'base-v1',
    from: input.from === undefined ? 'base-v0' : input.from,
  });

describe('BaseOrder', () => {
  it('builds a base of a line in the store the pool keeps', () => {
    const ordered = order({});

    expect(ordered.store.value).toBe('s3://team-a');
    expect(ordered.name.value).toBe('base-v1');
    expect(ordered.from?.value).toBe('base-v0');
    expect(order({ from: null }).from).toBeNull();
  });

  it('refuses a pool that keeps no store', () => {
    expect(() => order({ kept: null })).toThrow(
      'The pool or trust keeps no working copies in a store',
    );
  });

  it('refuses a line that keeps its working copies in another store', () => {
    expect(() => order({ line: lineIn('s3://team-b') })).toThrow(
      'Line acme/delivery keeps its working copies in s3://team-b, not in the store of the pool or trust, s3://team-a.',
    );
  });

  it('refuses a line with no repositories', () => {
    expect(() => order({ line: lineIn('s3://team-a', []) })).toThrow(
      BaseOrderRefusedError,
    );
  });

  it('refuses a name or a from that is not a snapshot name', () => {
    expect(() => order({ name: 'base v1' })).toThrow(InvalidIdentifierError);
    expect(() => order({ from: '-old' })).toThrow(InvalidIdentifierError);
  });

  it('leaves the naming rules of a build to the build itself', () => {
    expect(order({ name: 'spotlight-base' }).name.value).toBe('spotlight-base');
    expect(order({ name: 'base-v1', from: 'base-v1' }).from?.value).toBe(
      'base-v1',
    );
  });

  it('keeps the line it builds, and the fingerprint of its setup', () => {
    const ordered = order({});

    expect(ordered.line.id.value).toBe('line_1');
    expect(ordered.fingerprint.value).toBe(
      WarmFingerprint.ofSetup(ordered.line).value,
    );
  });
});
