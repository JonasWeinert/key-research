// The shell's gate for plugin trees (plugins.md §4.1): every node, prop and slot is checked
// against the kit (crates/key-plugin-api `ui.rs`, schema/key-kit.json) before anything draws.
// Unknown components, props, slots or values fail the whole tree; nothing renders raw.
import { acceptsValue, KIT, type Node } from "@key/plugin-ui/kit";
import { isIconName } from "../icons";

export type { Node };
export const LIMITS = { nodes: 2_000, depth: 32, string: 20_000, children: 1_000 };
/** Props that name one of Key's icons. */
const ICON_PROPS = new Set(["Icon.name", "Button.icon", "IconButton.icon", "ListRow.icon", "EmptyState.icon"]);
const NODE_KEYS = new Set(["component", "key", "props", "children", "slots"]);

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;

function longString(value: unknown): boolean {
  if (typeof value === "string") return value.length > LIMITS.string;
  if (Array.isArray(value)) return value.some(longString);
  if (isObject(value)) return Object.values(value).some(longString);
  return false;
}

/** Why a tree is refused, or null when it may be drawn. */
export function validateTree(tree: unknown): string | null {
  let count = 0;
  const check = (node: unknown, depth: number, where: string): string | null => {
    if (++count > LIMITS.nodes) return `the tree has more than ${LIMITS.nodes} nodes`;
    if (depth > LIMITS.depth) return `the tree is deeper than ${LIMITS.depth}`;
    if (!isObject(node)) return `${where} is not a node`;
    for (const key of Object.keys(node)) if (!NODE_KEYS.has(key)) return `${where} has an unknown field ${key}`;
    const name = node.component;
    if (typeof name !== "string" || !Object.hasOwn(KIT.components, name)) return `${where}: unknown component ${String(name)}`;
    const spec = KIT.components[name];
    if (node.key !== undefined && node.key !== null && typeof node.key !== "string") return `${name}.key must be a string`;
    if (node.props !== undefined) {
      if (!isObject(node.props)) return `${name}.props is not an object`;
      for (const [prop, value] of Object.entries(node.props)) {
        const type = Object.hasOwn(spec.props, prop) ? spec.props[prop] : undefined;
        if (!type) return `${name} has no prop ${prop}`;
        if (!acceptsValue(type, value)) return `${name}.${prop} has an invalid value`;
        if (longString(value)) return `${name}.${prop} is too long`;
        if (ICON_PROPS.has(`${name}.${prop}`) && !isIconName(value)) return `${name}.${prop}: unknown icon ${String(value)}`;
      }
    }
    if (node.children !== undefined) {
      if (!Array.isArray(node.children)) return `${name}.children is not a list`;
      if (node.children.length && !spec.container) return `${name} takes no children`;
      if (node.children.length > LIMITS.children) return `${name} has too many children`;
      for (const [i, child] of node.children.entries()) {
        const problem = check(child, depth + 1, `${name}.children[${i}]`);
        if (problem) return problem;
      }
    }
    if (node.slots !== undefined) {
      if (!isObject(node.slots)) return `${name}.slots is not an object`;
      for (const [slot, nodes] of Object.entries(node.slots)) {
        if (!spec.slots.includes(slot)) return `${name} has no slot ${slot}`;
        if (!Array.isArray(nodes)) return `${name}.slots.${slot} is not a list`;
        for (const [i, child] of nodes.entries()) {
          const problem = check(child, depth + 1, `${name}.slots.${slot}[${i}]`);
          if (problem) return problem;
        }
      }
    }
    return null;
  };
  return tree === null ? null : check(tree, 0, "the root");
}
