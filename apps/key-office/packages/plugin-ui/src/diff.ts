// Tree patches: the reconciler sends the difference between two commits, the shell applies it.
// Children that keep their components and keys are diffed in place; any other change to a list
// replaces that list (kit trees are small; moves are rare).
import type { Json, Node } from "./kit";
import type { Patch, Path, Step } from "./protocol";

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
const aligned = (a: Node[], b: Node[]) => a.length === b.length && a.every((n, i) => n.component === b[i].component && (n.key ?? null) === (b[i].key ?? null));

export function diffTree(prev: Node | null, next: Node | null): Patch[] {
  if (!prev || !next || prev.component !== next.component || (prev.key ?? null) !== (next.key ?? null)) return same(prev, next) ? [] : [{ op: "root", node: next }];
  const out: Patch[] = [];
  diffNode(prev, next, [], out);
  return out;
}

function diffNode(prev: Node, next: Node, path: Path, out: Patch[]) {
  const a = prev.props ?? {}, b = next.props ?? {};
  const set: Record<string, Json> = {};
  for (const [k, v] of Object.entries(b)) if (!Object.hasOwn(a, k) || !same(a[k], v)) set[k] = v;
  const unset = Object.keys(a).filter((k) => !Object.hasOwn(b, k));
  if (Object.keys(set).length || unset.length) out.push({ op: "props", path, set, unset });
  const pc = prev.children ?? [], nc = next.children ?? [];
  if (aligned(pc, nc)) pc.forEach((child, i) => diffNode(child, nc[i], [...path, i], out));
  else out.push({ op: "children", path, children: nc });
  const ps = prev.slots ?? {}, ns = next.slots ?? {};
  for (const name of new Set([...Object.keys(ps), ...Object.keys(ns)])) {
    const x = ps[name], y = ns[name];
    if (x && y && aligned(x, y)) x.forEach((child, i) => diffNode(child, y[i], [...path, [name, i]], out));
    else if (!same(x, y)) out.push({ op: "slot", path, name, nodes: y ?? null });
  }
}

/** Applies patches to a tree without changing it; unchanged subtrees are shared. Throws on a
 *  path that does not exist (a malformed or out-of-order patch). */
export function applyPatches(tree: Node | null, patches: readonly Patch[]): Node | null {
  let root = tree;
  for (const patch of patches) {
    if (patch.op === "root") { root = patch.node; continue; }
    if (!root) throw new Error("patch before the first tree");
    root = update(root, patch.path, 0, (node) => {
      switch (patch.op) {
        case "replace": return patch.node;
        case "props": {
          const props = { ...(node.props ?? {}), ...patch.set };
          for (const k of patch.unset) delete props[k];
          return { ...node, props };
        }
        case "children": return { ...node, children: patch.children };
        case "slot": {
          const slots = { ...(node.slots ?? {}) };
          if (patch.nodes) slots[patch.name] = patch.nodes; else delete slots[patch.name];
          return { ...node, slots };
        }
      }
    });
  }
  return root;
}

function update(node: Node, path: Path, at: number, change: (node: Node) => Node): Node {
  if (at === path.length) return change(node);
  const step: Step = path[at];
  if (typeof step === "number") {
    const children = node.children ?? [];
    if (!Number.isInteger(step) || step < 0 || step >= children.length) throw new Error("patch path out of range");
    const copy = [...children];
    copy[step] = update(children[step], path, at + 1, change);
    return { ...node, children: copy };
  }
  if (!Array.isArray(step) || step.length !== 2) throw new Error("malformed patch path");
  const [name, index] = step;
  const list = node.slots && Object.hasOwn(node.slots, name) ? node.slots[name] : undefined;
  if (!list || !Number.isInteger(index) || index < 0 || index >= list.length) throw new Error("patch path out of range");
  const copy = [...list];
  copy[index] = update(list[index], path, at + 1, change);
  return { ...node, slots: { ...node.slots, [name]: copy } };
}
