export interface BuiltInIntegrationDto {
  readonly integration: string;
  readonly name: string;
  // Whether the team has an integration of this name, built in or its own.
  readonly added: boolean;
}
