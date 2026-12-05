export interface DesktopBridge {
  readonly platform: string;
  readonly extraWindow: boolean;
  setBadge(count: number): void;
  show(): void;
  authorize(url: string): void;
  signIn?(callbackURL: string): void;
  openWindow(path: string): void;
  forward(
    task: string,
    port: number,
    starting?: boolean,
  ): Promise<string | null>;
  setTheme(theme: string): void;
  close(): void;
  changeAddress(): void;
  openNotificationSettings(): void;
  onCommand(listener: (command: string) => void): () => void;
}

export interface ConnectBridge {
  current(): Promise<string>;
  save(address: string): Promise<boolean>;
  cancel(): void;
  fit(height: number): void;
}
