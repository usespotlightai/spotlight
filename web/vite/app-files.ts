import type { Plugin, Rolldown } from 'vite';

const APP_FILES = 'app-files.json';

export interface AppFiles {
  readonly shape: string;
  readonly pages: readonly string[];
  readonly others: readonly string[];
}

const isStyleOrFont = (file: string) => /\.(?:css|woff2)$/.test(file);

const pathOf = (file: string) => `/${file}`;

// The service worker stores the files of the pages, and any other file once it is used.
export const appFilesOf = (
  bundle: Rolldown.OutputBundle,
  source: string,
  shape: string,
): AppFiles => {
  const chunks = new Map(
    Object.values(bundle)
      .filter((each) => each.type === 'chunk')
      .map((each) => [each.fileName, each]),
  );
  const isOurs = (file: string) =>
    chunks.get(file)?.facadeModuleId?.startsWith(source) === true;
  const pages = new Set<string>();
  const left = [...chunks.values()]
    .filter((each) => each.isEntry)
    .map((each) => each.fileName);

  for (let file = left.pop(); file !== undefined; file = left.pop()) {
    const chunk = chunks.get(file);

    if (chunk && !pages.has(file)) {
      pages.add(file);
      left.push(...chunk.imports, ...chunk.dynamicImports.filter(isOurs));
    }
  }

  const assets = Object.keys(bundle).filter((file) =>
    file.startsWith('assets/'),
  );
  const listed = new Set([...pages, ...assets.filter(isStyleOrFont)]);

  return {
    shape,
    pages: [...listed].map(pathOf),
    others: assets.filter((file) => !listed.has(file)).map(pathOf),
  };
};

export const appFiles = (source: string, shape: string): Plugin => ({
  name: 'spotlight:app-files',
  apply: 'build',
  generateBundle: {
    order: 'post',
    handler(_options, bundle) {
      this.emitFile({
        type: 'asset',
        fileName: APP_FILES,
        source: JSON.stringify(appFilesOf(bundle, source, shape)),
      });
    },
  },
});
