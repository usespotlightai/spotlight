const INTERPRETERS = new Set([
  'node',
  'bun',
  'deno',
  'python',
  'python3',
  'ruby',
  'php',
  'java',
  'npx',
  'pnpm',
  'yarn',
  'npm',
  'uv',
]);

const baseName = (path: string): string => path.split('/').at(-1) ?? path;

const scriptOf = (command: readonly string[]): string | null => {
  const first = command.at(0);
  const rest = command.slice(1);

  if (first === undefined || !INTERPRETERS.has(baseName(first))) {
    return null;
  }

  const script = rest.find((each) => !each.startsWith('-'));

  return script === undefined ? null : baseName(script);
};

export const serverLabel = (server: {
  readonly process: string;
  readonly command: readonly string[];
  readonly title?: string | null;
  readonly label?: string | null;
}): string =>
  server.title ?? server.label ?? scriptOf(server.command) ?? server.process;
