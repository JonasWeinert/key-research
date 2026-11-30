// Seams in the renderer (docs/architecture/plugins.md §2.3): how one plugin's UI reaches
// another's without importing it. A provider registers a service under a seam in its own
// namespace (`org.key.feeds.follow`); a consumer asks for the seam by name and gets the service
// only while the provider is switched on, so what it draws from it comes and goes with the
// provider (registry.ts filters by `isPluginEnabled`). The service's type is shared as a
// type-only import, which is no runtime dependency.
import type { ReactNode } from "react";
import { ContributionPoint, useContributionPoint, type PluginId } from "./registry";

export const seams = new ContributionPoint<{ id: string }, object>("seams", (d) => d.id);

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
