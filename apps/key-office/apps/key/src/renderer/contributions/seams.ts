// Seams in the renderer (docs/architecture/plugins.md §2.3): how one plugin's UI reaches
// another's without importing it. A provider registers a service under a seam in its own
// namespace (`org.key.feeds.follow`); a consumer asks for the seam by name and gets the service
// only while the provider is switched on, so what it draws from it comes and goes with the
// provider (registry.ts filters by `isPluginEnabled`). The service's type is shared as a
// type-only import, which is no runtime dependency.
import type { ComponentType, ReactNode } from "react";
import type { PaletteProps } from "../Palette";
import type { shareTargets } from "../share/registry";
import { ContributionPoint, useContributionPoint, type PluginId } from "./registry";

export const seams = new ContributionPoint<{ id: string }, object>("seams", (d) => d.id);

/** The shell's own seams (org.key.shell): what UI loaded on demand (a plugin's tab, Settings ›
 *  Plugins) takes from the shell without importing the shell's modules. An import would tie that
 *  UI to the shell's start-up chunk, which other pages (a PDF tab) must never reach
 *  (entry-isolation-plugin.ts). The shell provides them as it starts. */
export const SHELL_PALETTE = "org.key.shell.palette";
export const SHELL_SHARE_TARGETS = "org.key.shell.share-targets";
/** `org.key.shell.palette`: the shell's search palette (renderer/Palette.tsx), to pick items. */
export interface ShellPalette {
  Palette: ComponentType<PaletteProps>;
}
/** `org.key.shell.share-targets`: the share targets point (renderer/share/registry.ts). */
export interface ShellShareTargets {
  shareTargets: typeof shareTargets;
}

/** Provides `service` under `seam`, which must be in the provider's namespace. */
export function provideSeam<T extends object>(owner: PluginId, seam: string, service: T): () => void {
  if (!seam.startsWith(`${owner}.`)) throw new Error(`${owner} can only provide seams under its own id, not ${seam}`);
  return seams.contribute(owner, { id: seam }, service);
}

/** The seam's service while its provider is on, else undefined. */
export function seam<T extends object>(id: string): T | undefined {
  return seams.all().find((entry) => entry.data.id === id)?.native as T | undefined;
}

/** Draws its children as they are: where a consumer wraps them in a provider's component
 *  while the provider is on (`useSeam(…)?.Provider ?? Passthrough`). */
export function Passthrough({ children }: { children?: ReactNode }) {
  return children;
}

/** `seam`, re-rendering when its provider is switched on or off. */
export function useSeam<T extends object>(id: string): T | undefined {
  useContributionPoint(seams);
  return seam<T>(id);
}
