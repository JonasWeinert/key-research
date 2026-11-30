// The shell's contribution points (docs/architecture/plugins.md §2.6, §4.3). A point holds
// data in the key-plugin-api shape (`MenuItem`, `ShareTarget`, `InspectorSection`, …) owned by
// one plugin, plus, for first-party code registered in-process, a native binding (what runs,
// or the React component that draws it). Every point filters through `accepts` (when.ts), so
// when-conditions are evaluated in one place. Registration returns its disposer (Cordis's
// `ctx.effect()`): a plugin switched off takes its entries away again.
import { useSyncExternalStore } from "react";
import { accepts, checkWhen, type When, type WhenContext } from "./when";

/** A first-party plugin id (`org.key.library`) or the shell's own (`org.key.shell`). */
export type PluginId = string;
const PLUGIN_ID = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*){2,}$/;

export interface Contributed<D, B> {
  owner: PluginId;
  data: D;
  native: B;
  /** Registration order, the tie-break after `order`. */
  seq: number;
}

let seq = 0;
const whenOf = (data: object): When | null | undefined => (data as { when?: When | null }).when;

/** `D` is the point's key-plugin-api shape; most carry a `when` (settings pages do not). */
export class ContributionPoint<D extends object, B = undefined> {
  private entries: Contributed<D, B>[] = [];
  private listeners = new Set<() => void>();
  private revision = 0;
  constructor(
    readonly id: string,
    /** The entry's identity within the point; contributing it again replaces it. */
    private readonly key: (data: D) => string,
    private readonly order: (data: D) => number = () => 0,
  ) {}

  contribute(owner: PluginId, data: D, native: B): () => void {
    if (!PLUGIN_ID.test(owner)) throw new Error(`${this.id}: "${owner}" is not a plugin id`);
    const when = whenOf(data);
    if (when) checkWhen(when);
    const entry: Contributed<D, B> = { owner, data, native, seq: seq++ };
    const key = this.key(data);
    this.entries = [...this.entries.filter((e) => this.key(e.data) !== key), entry];
    this.changed();
    return () => {
      if (!this.entries.includes(entry)) return;
      this.entries = this.entries.filter((e) => e !== entry);
      this.changed();
    };
  }

  /** Every entry, by `order` then registration. */
  all = (): readonly Contributed<D, B>[] => this.sorted();
  /** The entries whose when-condition accepts this context. */
  visible(context: WhenContext, filter: (data: D) => boolean = () => true): Contributed<D, B>[] {
    return this.sorted().filter((e) => filter(e.data) && accepts(whenOf(e.data), context));
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  snapshot = () => this.revision;

  private cache?: { revision: number; list: Contributed<D, B>[] };
  private sorted() {
    if (this.cache?.revision !== this.revision) this.cache = { revision: this.revision, list: [...this.entries].sort((a, b) => this.order(a.data) - this.order(b.data) || a.seq - b.seq) };
    return this.cache.list;
  }
  private changed() {
    this.revision++;
    this.listeners.forEach((listener) => listener());
  }
}

/** Re-renders when a point's entries change. */
export function useContributionPoint(point: { subscribe: (listener: () => void) => () => void; snapshot: () => number }) {
  return useSyncExternalStore(point.subscribe, point.snapshot, point.snapshot);
}
