// What Terraform's own reader said of the files that the oracles of the config files write: see hcl/answers.go.txt.
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface TerraformRead {
  readonly literal?: true;
  readonly value?: unknown;
  readonly reference?: readonly string[];
  readonly file?: string;
  readonly items?: readonly TerraformRead[];
  readonly entries?: Readonly<Partial<Record<string, TerraformRead>>>;
}

export interface TerraformBody {
  readonly attributes: readonly {
    readonly name: string;
    readonly start: number;
    readonly end: number;
    readonly read: TerraformRead;
  }[];
  readonly blocks: readonly {
    readonly type: string;
    readonly labels: readonly string[];
    readonly start: number;
    readonly end: number;
    readonly body: TerraformBody;
  }[];
}

export type Files = Readonly<Record<string, string>>;

export interface TerraformEdited {
  // Terraform refuses the file, before or after.
  readonly refused?: true;
  // Of the attributes asked about, null where one is left out.
  readonly values?: readonly unknown[];
  // Every other attribute or block that says something else than before.
  readonly others?: readonly string[];
}

const answers: ReadonlyMap<string, unknown> = new Map(
  readFileSync(join(__dirname, 'hcl', 'answers.jsonl'), 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- hcl/answers.go.txt writes them
    .map((line) => JSON.parse(line) as [string, unknown]),
);

const program = createHash('sha256')
  .update(readFileSync(join(__dirname, 'hcl', 'answers.go.txt')))
  .digest('hex');

const said = (question: object): unknown => {
  const key = createHash('sha256')
    .update(JSON.stringify(question))
    .digest('hex')
    .slice(0, 16);
  // oxlint-disable-next-line node/no-process-env -- where to write the questions down
  const asking = process.env.HCL_QUESTIONS;

  if (asking !== undefined) {
    // Behind what is there: the oracles run beside each other. Remove the file before asking again.
    appendFileSync(asking, `${JSON.stringify({ key, ...question })}\n`);
  }

  return answers.get('answers.go') === program ? answers.get(key) : undefined;
};

const UNASKED =
  'Terraform was never asked, or by another version of hcl/answers.go.txt, which says how to ask';

// Null when Terraform refuses the text.
export const terraformReads = (text: string): TerraformBody | null => {
  const answer = said({ text });

  if (answer === undefined) {
    throw new Error(UNASKED);
  }

  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- hcl/answers.go.txt says so of a text
  return answer as TerraformBody | null;
};

export const terraformAfter = (question: {
  readonly before: Files;
  readonly after: Files;
  // Such as main.tf/resource.spotlight_line.core/station:build/model.
  readonly asked: readonly string[];
}): TerraformEdited =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- hcl/answers.go.txt says so of an edit
  (said({
    before: question.before,
    after: question.after,
    asked: question.asked,
  }) as TerraformEdited | undefined) ?? { others: [UNASKED] };
