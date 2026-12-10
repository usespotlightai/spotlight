import {
  infrastructureRerunOf,
  MAX_INFRASTRUCTURE_RERUNS,
} from '@github/domain/services/infrastructure-rerun';
import { describe, expect, it } from 'vitest';

const FAILED_AT = new Date('2026-12-10T09:49:00Z');

describe('infrastructureRerunOf', () => {
  it('runs a first failed attempt again a minute later', () => {
    expect(infrastructureRerunOf(1, FAILED_AT)).toEqual({
      kind: 'due',
      at: new Date('2026-12-10T09:50:00Z'),
    });
  });

  it('waits longer after each attempt that failed so', () => {
    expect(infrastructureRerunOf(2, FAILED_AT)).toEqual({
      kind: 'due',
      at: new Date('2026-12-10T09:54:00Z'),
    });
    expect(infrastructureRerunOf(3, FAILED_AT)).toEqual({
      kind: 'due',
      at: new Date('2026-12-10T10:04:00Z'),
    });
  });

  it('runs no more once the last wait is spent', () => {
    expect(
      infrastructureRerunOf(MAX_INFRASTRUCTURE_RERUNS + 1, FAILED_AT),
    ).toEqual({ kind: 'exhausted' });
  });

  it('reads an attempt GitHub did not number as the first', () => {
    expect(infrastructureRerunOf(0, FAILED_AT)).toEqual(
      infrastructureRerunOf(1, FAILED_AT),
    );
  });
});
