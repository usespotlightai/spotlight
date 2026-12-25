import type { Rolldown } from 'vite';
import { describe, expect, it } from 'vitest';

import { partial } from '../src/test/partial.ts';
import { appFilesOf } from './app-files.ts';

const chunk = (
  name: string,
  extra: Partial<Rolldown.OutputChunk> = {},
): [string, Rolldown.OutputChunk] => [
  `assets/${name}.js`,
  partial<Rolldown.OutputChunk>({
    type: 'chunk',
    fileName: `assets/${name}.js`,
    isEntry: false,
    facadeModuleId: null,
    imports: [],
    dynamicImports: [],
    ...extra,
  }),
];

const asset = (fileName: string): [string, Rolldown.OutputAsset] => [
  fileName,
  partial<Rolldown.OutputAsset>({ type: 'asset', fileName }),
];

describe('the files of the app', () => {
  it('are those that start it, the pages with all they import, and the rest', () => {
    const files = appFilesOf(
      Object.fromEntries<Rolldown.OutputChunk | Rolldown.OutputAsset>([
        chunk('index', {
          isEntry: true,
          facadeModuleId: '/app/index.html',
          imports: ['assets/react.js'],
          dynamicImports: ['assets/Board.js', 'assets/cobol.js'],
        }),
        chunk('react'),
        chunk('Board', {
          facadeModuleId: '/app/src/routes/Board.tsx',
          imports: ['assets/drag.js', 'assets/react.js'],
        }),
        chunk('drag'),
        chunk('cobol', { facadeModuleId: '/app/node_modules/cobol.js' }),
        asset('assets/index.css'),
        asset('assets/inter.woff2'),
        asset('index.html'),
      ]),
      '/app/src',
      '2-api',
    );

    expect(files.shape).toBe('2-api');

    expect(files.pages.toSorted()).toEqual([
      '/assets/Board.js',
      '/assets/drag.js',
      '/assets/index.css',
      '/assets/index.js',
      '/assets/inter.woff2',
      '/assets/react.js',
    ]);
    expect(files.others).toEqual(['/assets/cobol.js']);
  });
});
