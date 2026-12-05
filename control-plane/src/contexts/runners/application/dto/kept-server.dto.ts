export interface KeptServerDto {
  readonly port: number;
  readonly address: string;
  readonly process: string;
  readonly command: readonly string[];
  readonly cwd: string;
  readonly title: string | null;
  readonly label: string | null;
}
