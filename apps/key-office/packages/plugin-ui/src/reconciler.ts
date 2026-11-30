// A React reconciler whose host components are the kit's names (plugins.md §3.3, Raycast's
// model). It keeps a small instance tree inside the worker; after every commit it serialises
// the tree to a kit `Node`, diffs it against the last one sent and hands the patches on.
// Function props become `{"$handler": id}`: the id is stable for an instance and prop, so a
// re-render with a new closure sends nothing, and the shell's event finds the current function.
import Reconciler from "react-reconciler";
import { ConcurrentRoot } from "react-reconciler/constants";
import type { ReactNode } from "react";
import { acceptsValue, isKitComponent, KIT, type Json, type Node } from "./kit";
import { diffTree } from "./diff";
import type { Patch } from "./protocol";

/** The host type a slot wrapper renders: its children go to the parent's `slots[name]`. */
export const SLOT = "KeySlot";

interface Instance {
  id: number;
  type: string;
  key: string | null;
  props: Record<string, unknown>;
  children: Instance[];
  hidden: boolean;
}
interface Container {
  children: Instance[];
  commit(): void;
}

let nextId = 1;
interface Fiber { key?: string | null; type?: unknown; child?: Fiber | null; sibling?: Fiber | null; return?: Fiber | null }
/** A row's React key: its own, or that of the kit wrapper component (`<ListRow key>`) that
 *  renders it as its only child. */
function keyOf(fiber: Fiber | undefined): string | null {
  for (let f = fiber; f; f = f.return ?? undefined) {
    if (f.key != null) return String(f.key);
    const parent = f.return;
    if (!parent || typeof parent.type !== "function" || parent.child !== f || f.sibling) return null;
  }
  return null;
}
const DefaultEventPriority = 0b10000;
let currentPriority = 0;

/** Throws a plugin author's mistake at once (the shell would reject the tree anyway). */
function check(type: string, props: Record<string, unknown>) {
  if (type === SLOT) {
    if (typeof props.name !== "string") throw new Error("KeySlot needs a name");
    return;
  }
  if (!isKitComponent(type)) throw new Error(`<${type}> is not a Key kit component`);
  const spec = KIT.components[type];
  for (const [name, value] of Object.entries(props)) {
    if (name === "children" || value === undefined) continue;
    const prop = spec.props[name];
    if (!prop) throw new Error(`${type} has no prop ${name}`);
    if (prop.type === "handler") {
      if (typeof value !== "function") throw new Error(`${type}.${name} must be a function`);
    } else if (!acceptsValue(prop, value)) throw new Error(`${type}.${name} has an invalid value`);
  }
}

const ownProps = (props: Record<string, unknown>) => {
  const { children: _children, ...rest } = props;
  return rest;
};

const hostConfig = {
  rendererPackageName: "@key/plugin-ui",
  rendererVersion: "0.1.0",
  supportsMutation: true,
  supportsPersistence: false,
  supportsHydration: false,
  isPrimaryRenderer: true,
  noTimeout: -1,
  scheduleTimeout: setTimeout,
  cancelTimeout: clearTimeout,
  supportsMicrotasks: true,
  scheduleMicrotask: queueMicrotask,
  NotPendingTransition: null,
  HostTransitionContext: { $$typeof: Symbol.for("react.context"), _currentValue: null, _currentValue2: null, _threadCount: 0, Provider: null, Consumer: null },

  getRootHostContext: () => ({}),
  getChildHostContext: (parent: object) => parent,
  getPublicInstance: (instance: Instance) => instance,
  prepareForCommit: () => null,
  resetAfterCommit: (container: Container) => container.commit(),
  preparePortalMount: () => {},
  shouldSetTextContent: () => false,
  createInstance(type: string, props: Record<string, unknown>, _root: Container, _host: object, fiber: Fiber): Instance {
    check(type, props);
    return { id: nextId++, type, key: keyOf(fiber), props: ownProps(props), children: [], hidden: false };
  },
  createTextInstance(text: string): never {
    throw new Error(`Text "${text.slice(0, 40)}" must be inside <Text>, not loose in the tree`);
  },
  appendInitialChild: (parent: Instance, child: Instance) => void parent.children.push(child),
  finalizeInitialChildren: () => false,
  commitMount: () => {},
  appendChild: (parent: Instance, child: Instance) => move(parent.children, child),
  appendChildToContainer: (container: Container, child: Instance) => move(container.children, child),
  insertBefore: (parent: Instance, child: Instance, before: Instance) => move(parent.children, child, before),
  insertInContainerBefore: (container: Container, child: Instance, before: Instance) => move(container.children, child, before),
  removeChild: (parent: Instance, child: Instance) => remove(parent.children, child),
  removeChildFromContainer: (container: Container, child: Instance) => remove(container.children, child),
  clearContainer: (container: Container) => void container.children.splice(0),
  commitUpdate(instance: Instance, type: string, _old: Record<string, unknown>, next: Record<string, unknown>) {
    check(type, next);
    instance.props = ownProps(next);
  },
  commitTextUpdate: () => {},
  resetTextContent: () => {},
  hideInstance: (instance: Instance) => void (instance.hidden = true),
  unhideInstance: (instance: Instance) => void (instance.hidden = false),
  hideTextInstance: () => {},
  unhideTextInstance: () => {},
  detachDeletedInstance: () => {},
  beforeActiveInstanceBlur: () => {},
  afterActiveInstanceBlur: () => {},
  getInstanceFromNode: () => null,
  getInstanceFromScope: () => null,
  prepareScopeUpdate: () => {},
  setCurrentUpdatePriority: (priority: number) => void (currentPriority = priority),
  getCurrentUpdatePriority: () => currentPriority,
  resolveUpdatePriority: () => currentPriority || DefaultEventPriority,
  trackSchedulerEvent: () => {},
  resolveEventType: () => null,
  resolveEventTimeStamp: () => -1.1,
  shouldAttemptEagerTransition: () => false,
  requestPostPaintCallback: () => {},
  maySuspendCommit: () => false,
  maySuspendCommitOnUpdate: () => false,
  maySuspendCommitInSyncRender: () => false,
  preloadInstance: () => true,
  startSuspendingCommit: () => {},
  suspendInstance: () => {},
  waitForCommitToBeReady: () => null,
  resetFormInstance: () => {},
  bindToConsole: (methodName: "log", args: unknown[]) => Function.prototype.bind.call(console[methodName], console, ...args),
};

function move(list: Instance[], child: Instance, before?: Instance) {
  const at = list.indexOf(child);
  if (at >= 0) list.splice(at, 1);
  const to = before ? list.indexOf(before) : -1;
  if (to >= 0) list.splice(to, 0, child); else list.push(child);
}
function remove(list: Instance[], child: Instance) {
  const at = list.indexOf(child);
  if (at >= 0) list.splice(at, 1);
}

// The host config is checked against the reconciler at runtime; its TS types lag its fields.
const reconciler = Reconciler(hostConfig as unknown as Parameters<typeof Reconciler>[0]);

/** Turns instances into kit nodes, recording each function prop under its stable id. */
function serialise(instance: Instance, handlers: Map<string, (...args: never[]) => unknown>): Node {
  const props: Record<string, Json> = {};
  for (const [name, value] of Object.entries(instance.props)) {
    if (value === undefined) continue;
    if (typeof value === "function") {
      const id = `${instance.id}.${name}`;
      handlers.set(id, value as (...args: never[]) => unknown);
      props[name] = { $handler: id };
    } else props[name] = value as Json;
  }
  const node: Node = { component: instance.type };
  if (instance.key !== null) node.key = instance.key;
  if (Object.keys(props).length) node.props = props;
  const shown = instance.children.filter((c) => !c.hidden);
  const children = shown.filter((c) => c.type !== SLOT).map((c) => serialise(c, handlers));
  if (children.length) node.children = children;
  for (const slot of shown.filter((c) => c.type === SLOT)) {
    const nodes = slot.children.filter((c) => !c.hidden).map((c) => serialise(c, handlers));
    if (nodes.length) (node.slots ??= {})[slot.props.name as string] = nodes;
  }
  return node;
}

export interface Surface {
  /** Renders a new element (new props) into the surface. */
  render(element: ReactNode): void;
  /** Calls a handler the shell named, inside a synchronous React update. */
  dispatch(handler: string, args: Json[]): unknown;
  /** The last tree sent. */
  tree(): Node | null;
  unmount(): void;
}

export interface SurfaceOptions {
  commit(patches: Patch[]): void;
  error(error: unknown): void;
}

/** A React root whose commits become kit-tree patches. */
export function createSurface({ commit, error }: SurfaceOptions): Surface {
  let last: Node | null = null;
  let handlers = new Map<string, (...args: never[]) => unknown>();
  const container: Container = {
    children: [],
    commit() {
      const next = new Map<string, (...args: never[]) => unknown>();
      const shown = container.children.filter((c) => !c.hidden && c.type !== SLOT);
      const tree = shown.length === 0 ? null : shown.length === 1 ? serialise(shown[0], next) : { component: "Stack", children: shown.map((c) => serialise(c, next)) };
      handlers = next;
      const patches = diffTree(last, tree);
      last = tree;
      if (patches.length) commit(patches);
    },
  };
  const report = (e: unknown) => error(e);
  const create = reconciler.createContainer as unknown as (...args: unknown[]) => unknown;
  const root = create(container, ConcurrentRoot, null, false, null, "", report, report, report, () => {}, null);
  const run = (element: ReactNode) => {
    const sync = (reconciler as unknown as { updateContainerSync: (e: ReactNode, r: unknown, p: null, cb: null) => void; flushSyncWork: () => void });
    sync.updateContainerSync(element, root, null, null);
    sync.flushSyncWork();
  };
  return {
    render: run,
    dispatch(handler, args) {
      const fn = handlers.get(handler);
      if (!fn) throw new Error(`No handler ${handler}`);
      let result: unknown;
      const sync = reconciler as unknown as { flushSyncFromReconciler: (fn: () => void) => void; flushSyncWork: () => void };
      sync.flushSyncFromReconciler(() => { result = (fn as (...a: Json[]) => unknown)(...args); });
      sync.flushSyncWork();
      return result;
    },
    tree: () => last,
    unmount() {
      run(null);
      handlers.clear();
    },
  };
}
