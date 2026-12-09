import {
  BASE_BUILD_ERROR_CHARACTERS,
  BASE_BUILD_WINDOWS,
  type BaseBuildStateView,
  type BaseBuildView,
} from '@runners/application/ports/base-builds.port';

export const BASE_BUILD_WINDOWS_DTO = BASE_BUILD_WINDOWS;

export const BASE_BUILD_ERROR_CHARACTERS_DTO = BASE_BUILD_ERROR_CHARACTERS;

export type BaseBuildStateDto = BaseBuildStateView;

export type BaseBuildDto = BaseBuildView;

export type OrderedBaseBuildDto =
  | { readonly outcome: 'unauthorized' }
  | { readonly outcome: 'ordered'; readonly build: BaseBuildDto };

export type FoundBaseBuildDto =
  | { readonly outcome: 'unauthorized' }
  | { readonly outcome: 'unknown' }
  | { readonly outcome: 'found'; readonly build: BaseBuildDto };
