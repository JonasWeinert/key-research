// What the app lends the browser bridge (org.key.browser-bridge) as the seam
// `org.key.shell.browserExtension`: where its pairings and received files live, and what the
// paired extension may reach in Key (the library through actions and host commands, the
// workspaces, the theme, plugins' declarative page contributions). The bridge owns the local
// connection and its protocol; the app owns these.
export const BROWSER_EXTENSION_SEAM = "org.key.shell.browserExtension";

export interface BrowserExtensionHost {
  /** False in test runs: nothing may listen on the extension's fixed local address. */
  listen: boolean;
  /** The paired browsers (userData/browser-bridge.json, kept across turning the bridge off). */
  file: string;
  /** Where a received PDF waits until its caller takes it. */
  incoming: string;
  /** Reload paired development extensions when their build changes (never in a release). */
  developmentReload: boolean;
  /** The built extension's folder for a kind of browser; undefined when this build carries none. */
  extensionFolder(kind: "chrome" | "firefox"): string | undefined;
  /** Shows a file in Finder. */
  reveal(path: string): void;
  invoke<T = unknown>(command: string, args: Record<string, unknown>, workspaceId: string): Promise<T>;
  action<T = unknown>(name: string, params: Record<string, unknown>): Promise<T>;
  /** The workspace a request names, else the front window's, else the most recent. */
  workspace(requested?: string): { id: string; name: string };
  workspaces(): { id: string; name: string }[];
  /** The library changed (a save from the browser). */
  changed(): void;
  /** The active plugin theme's colours. */
  theme(): Promise<{ id: string; colors: Partial<Record<"light" | "dark", Record<string, string>>> } | undefined>;
  /** Plugins' declarative page contributions (K8): data only, run in Key, granted per site. */
  contributions(url: string): Promise<unknown>;
  contribute(input: unknown): Promise<unknown>;
}
