/** Settings › Local API & command line (org.key.cli): putting the bundled `key` tool on the shell's PATH. */
export interface CliLocation {
  /** The folder the `key` link goes in. */
  dir: string;
  /** "~/.local/bin" or "/usr/local/bin" as people read it. */
  label: string;
  /** Key can create the link itself (otherwise Settings shows the sudo command). */
  writable: boolean;
  /** The folder is on the login shell's PATH (null when the PATH couldn't be read). */
  onPath: boolean | null;
  /** What `key` there is: missing, this Key's tool, or something else. */
  installed: "none" | "key" | "other";
  /** Where an existing `key` link points. */
  target?: string;
}
export interface CliInstallStatus {
  /** The `key` binary this Key ships; null when this build has none. */
  binary: string | null;
  locations: CliLocation[];
  /** The login shell (for PATH guidance): zsh, bash or fish. */
  shell: string;
}
export interface CliInstallBridge {
  status(): Promise<CliInstallStatus>;
  install(dir: string): Promise<CliInstallStatus>;
  uninstall(dir: string): Promise<CliInstallStatus>;
}
