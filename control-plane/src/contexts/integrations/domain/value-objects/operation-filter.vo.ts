import { InvalidIntegrationPartError } from '@integrations/domain/exceptions/invalid-integration-part.error';

const GLOB = /^[a-z0-9*-]+$/;

// Each piece between two * is taken where it first fits, so no pattern makes a name be tried again and again.
const fits = (glob: string, name: string): boolean => {
  const [start = '', ...others] = glob.split('*');
  const end = others.pop();

  if (end === undefined) {
    return name === glob;
  }

  if (!name.startsWith(start)) {
    return false;
  }

  let from = start.length;

  for (const piece of others) {
    const at = name.indexOf(piece, from);

    if (at === -1) {
      return false;
    }

    from = at + piece.length;
  }

  return name.length - end.length >= from && name.endsWith(end);
};

export class OperationFilter {
  private constructor(
    readonly include: readonly string[],
    readonly exclude: readonly string[],
  ) {}

  static of(input: {
    include?: readonly string[];
    exclude?: readonly string[];
  }): OperationFilter {
    const include = input.include ?? [];
    const exclude = input.exclude ?? [];

    for (const glob of [...include, ...exclude]) {
      if (!GLOB.test(glob)) {
        throw new InvalidIntegrationPartError(
          `tool filter ${JSON.stringify(glob)}`,
          'is a tool name in lowercase words joined by dashes, with * for any run of letters, as in *-issue*',
        );
      }
    }

    return new OperationFilter(include, exclude);
  }

  matches(name: string): boolean {
    const matches = (glob: string) => fits(glob, name);

    return (
      (this.include.length === 0 || this.include.some(matches)) &&
      !this.exclude.some(matches)
    );
  }
}
