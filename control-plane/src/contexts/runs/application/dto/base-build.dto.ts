import type {
  BaseBuildRecord,
  BaseBuildState,
} from '@runs/application/ports/base-build-orders.port';

export type BaseBuildStateDto = BaseBuildState;

export type BaseBuildDto = BaseBuildRecord;

export type OrderedBaseBuildDto =
  | { readonly outcome: 'unauthorized' }
  | { readonly outcome: 'ordered'; readonly build: BaseBuildDto };

export type FoundBaseBuildDto =
  | { readonly outcome: 'unauthorized' }
  | { readonly outcome: 'unknown' }
  | { readonly outcome: 'found'; readonly build: BaseBuildDto };
