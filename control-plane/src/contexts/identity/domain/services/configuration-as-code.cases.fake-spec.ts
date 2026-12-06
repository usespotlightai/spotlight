export interface AsCodeCase {
  readonly name: string;
  readonly by: 'someone' | 'spotlight';
  readonly client: string;
  readonly resource: string;
  readonly counts: boolean;
}

export const AS_CODE_CASES: readonly AsCodeCase[] = [
  {
    name: 'the Terraform provider changes a line',
    by: 'someone',
    client: 'terraform-provider/0.2.0',
    resource: 'line',
    counts: true,
  },
  {
    name: 'a script without a client changes a secret',
    by: 'someone',
    client: 'unknown',
    resource: 'secret',
    counts: true,
  },
  {
    name: 'the web app changes a line',
    by: 'someone',
    client: 'web',
    resource: 'line',
    counts: false,
  },
  {
    name: 'the spotlight command sets a secret',
    by: 'someone',
    client: 'cli/1.2.3',
    resource: 'secret',
    counts: false,
  },
  {
    name: 'the Terraform provider exchanges a token through a trust',
    by: 'someone',
    client: 'terraform-provider/0.2.0',
    resource: 'workspace-token',
    counts: false,
  },
  {
    name: 'Terraform locks or writes its state in Spotlight’s backend',
    by: 'someone',
    client: 'unknown',
    resource: 'terraform-state',
    counts: false,
  },
  {
    name: 'Spotlight seeds a line',
    by: 'spotlight',
    client: 'web',
    resource: 'line',
    counts: false,
  },
];
