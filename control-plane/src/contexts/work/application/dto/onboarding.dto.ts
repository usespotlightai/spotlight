export const SETUP_STEP_KEYS = ['github', 'harness', 'configuration'] as const;

type SetupStepKeyName = (typeof SETUP_STEP_KEYS)[number];

export const PROVISIONING_NAMES = ['pending', 'done'] as const;

export type ProvisioningName = (typeof PROVISIONING_NAMES)[number];

export interface SetupStepDto {
  readonly key: SetupStepKeyName;
  readonly title: string;
  readonly description: string;
  readonly done: boolean;
}

export interface OnboardingDto {
  readonly provisioning: ProvisioningName;
  readonly steps: readonly SetupStepDto[];
}
