// Draws a validated kit tree with Key's own components (packages/design-system and the shell's
// native controls), so a sandboxed plugin looks like Key in both themes. Handler props call the
// plugin back through the surface; `action` props run a catalogue action as the plugin.
import { createContext, Fragment, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Badge, Button, Checkbox, EmptyState, FieldRow, Input, List, ListRow, Select, Textarea, Toolbar } from "@key/design-system";
import type { Json, Node } from "@key/plugin-ui/kit";
import { Icon, isIconName, type IconName } from "../icons";

export interface KitHost {
  /** Calls a `$handler` with JSON arguments. */
  dispatch(handler: string, args: Json[]): void;
  /** Runs a `Button.action` as the plugin. */
  action(name: string, params: Record<string, unknown>): void;
  /** A package image as a data URL (null when it is not one). */
  asset(path: string): Promise<string | null>;
  /** An item's title for ItemRow (null when it cannot be read): a `key://<kind>/<id>` link,
   *  or a source's id. */
  item(itemId: string): Promise<{ title: string; subtitle?: string; icon?: string } | null>;
  /** An `Image.src` of `item:…`: the item's thumbnail as a data URL (null without one). */
  itemImage?(src: string): Promise<string | null>;
}
const Host = createContext<KitHost | null>(null);
const useHost = () => useContext(Host)!;

type Props = Record<string, Json>;
const handlerOf = (value: Json | undefined) => (value && typeof value === "object" && !Array.isArray(value) && typeof value.$handler === "string" ? value.$handler : undefined);
const str = (value: Json | undefined) => (typeof value === "string" ? value : undefined);
const num = (value: Json | undefined) => (typeof value === "number" ? value : undefined);

function useCall(props: Props, name: string) {
  const host = useHost();
  const handler = handlerOf(props[name]);
  return handler ? (...args: Json[]) => host.dispatch(handler, args) : undefined;
}
function useAction(props: Props) {
  const host = useHost();
  const ref = props.action;
  if (!ref) return undefined;
  const { name, params } = typeof ref === "string" ? { name: ref, params: {} } : (ref as { name: string; params?: Record<string, unknown> });
  return () => host.action(name, params ?? {});
}

/** A text input that keeps its own value while typing; the plugin's value wins when it changes. */
function useControlled(value: string | undefined, onChange?: (...args: Json[]) => void) {
  const [local, setLocal] = useState(value ?? "");
  const sent = useRef(value ?? "");
  useEffect(() => {
    if (value !== undefined && value !== sent.current) {
      sent.current = value;
      setLocal(value);
    }
  }, [value]);
  return [local, (next: string) => { setLocal(next); sent.current = next; onChange?.(next); }] as const;
}

function Children({ nodes }: { nodes?: Node[] }) {
  return <>{nodes?.map((node, i) => <KitNode key={node.key ?? `${node.component}:${i}`} node={node} />)}</>;
}
const slot = (node: Node, name: string) => (node.slots?.[name]?.length ? <Children nodes={node.slots[name]} /> : null);

/** A small, safe Markdown subset: paragraphs, headings, lists, bold, italics and code. */
function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index > last) out.push(text.slice(last, match.index));
    const m = match[0];
    if (m.startsWith("**")) out.push(<strong key={out.length}>{m.slice(2, -2)}</strong>);
    else if (m.startsWith("`")) out.push(<code key={out.length}>{m.slice(1, -1)}</code>);
    else if (m.startsWith("[")) out.push(<span key={out.length} className="kx-kit-link" title={m.slice(m.indexOf("](") + 2, -1)}>{m.slice(1, m.indexOf("]("))}</span>);
    else out.push(<em key={out.length}>{m.slice(1, -1)}</em>);
    last = match.index + m.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
function MarkdownView({ source }: { source: string }) {
  const blocks = source.split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
  return (
    <div className="kx-kit-markdown">
      {blocks.map((block, i) => {
        const lines = block.split("\n");
        if (lines.every((l) => /^\s*[-*] /.test(l))) return <ul key={i}>{lines.map((l, j) => <li key={j}>{inline(l.replace(/^\s*[-*] /, ""))}</li>)}</ul>;
        const heading = /^(#{1,3}) (.*)$/.exec(block);
        if (heading && lines.length === 1) return <h5 key={i}>{inline(heading[2])}</h5>;
        return <p key={i}>{inline(lines.join(" "))}</p>;
      })}
    </div>
  );
}

function ImageView({ props }: { props: Props }) {
  const host = useHost();
  const [src, setSrc] = useState<string | null>(null);
  const path = str(props.src) ?? "";
  useEffect(() => {
    let live = true;
    const read = path.startsWith("item:") ? (host.itemImage?.(path) ?? Promise.resolve(null)) : host.asset(path);
    void read.then((url) => live && setSrc(url), () => live && setSrc(null));
    return () => void (live = false);
  }, [host, path]);
  return src ? <img className="kx-kit-image" src={src} alt={str(props.alt) ?? ""} width={num(props.width)} height={num(props.height)} /> : null;
}

function ItemRowView({ node }: { node: Node }) {
  const host = useHost();
  const props = node.props ?? {};
  const itemId = str(props.itemId) ?? "";
  const onPress = useCall(props, "onPress");
  const [item, setItem] = useState<{ title: string; subtitle?: string; icon?: string } | null>(null);
  useEffect(() => {
    let live = true;
    void host.item(itemId).then((found) => live && setItem(found));
    return () => void (live = false);
  }, [host, itemId]);
  return (
    <ListRow as="button" leading={<Icon name={item?.icon && isIconName(item.icon) ? item.icon : "doc"} size={14} />} detail={item?.subtitle} trailing={slot(node, "trailing")} onClick={() => onPress?.()}>
      {item?.title ?? "Untitled"}
    </ListRow>
  );
}

function TextInput({ props, kind }: { props: Props; kind: "text" | "search" | "area" }) {
  const onChange = useCall(props, "onChange");
  const onSubmit = useCall(props, "onSubmit");
  const [value, set] = useControlled(str(props.value), onChange);
  const common = { value, placeholder: str(props.placeholder), disabled: props.disabled === true, "aria-label": str(props.placeholder) };
  if (kind === "area") return <Textarea {...common} rows={num(props.rows) ?? 3} onChange={(e) => set(e.target.value)} />;
  return (
    <Input
      {...common}
      type={kind === "search" ? "search" : "text"}
      className={kind === "search" ? "kx-kit-search" : undefined}
      onChange={(e) => set(e.target.value)}
      onKeyDown={(e) => { if (e.key === "Enter") onSubmit?.(value); }}
    />
  );
}

function ListView({ node }: { node: Node }) {
  const props = node.props ?? {};
  const onSelect = useCall(props, "onSelect");
  const onOpen = useCall(props, "onOpen");
  const selection = props.selection;
  const selected = (key: string | null | undefined) => key != null && (selection === key || (Array.isArray(selection) && selection.includes(key)));
  const rows = node.children ?? [];
  if (!rows.length) return str(props.emptyTitle) ? <p className="kx-kit-empty-list">{str(props.emptyTitle)}</p> : null;
  return (
    <List role="listbox" className="kx-kit-list">
      {rows.map((row, i) => (
        <KitNode key={row.key ?? i} node={row} row={{ selected: selected(row.key), select: () => row.key != null && onSelect?.(row.key), open: () => row.key != null && onOpen?.(row.key) }} />
      ))}
    </List>
  );
}

interface RowState { selected: boolean; select(): void; open(): void }

function KitNode({ node, row }: { node: Node; row?: RowState }) {
  const props = node.props ?? {};
  const onPress = useCall(props, "onPress");
  const onChange = useCall(props, "onChange");
  const onSubmit = useCall(props, "onSubmit");
  const action = useAction(props);
  switch (node.component) {
    case "Stack":
      return <div className="kx-kit-stack" data-direction={str(props.direction) ?? "vertical"} data-gap={str(props.gap) ?? "medium"} data-align={str(props.align)}><Children nodes={node.children} /></div>;
    case "Section":
      return (
        <section className="kx-kit-section">
          {(str(props.title) || node.slots?.accessory) && <header><h4>{str(props.title)}</h4>{slot(node, "accessory")}</header>}
          <div className="kx-kit-section-body"><Children nodes={node.children} /></div>
          {str(props.footer) && <p className="kx-kit-footer">{str(props.footer)}</p>}
        </section>
      );
    case "Form":
      return <form className="kx-kit-form" onSubmit={(e) => { e.preventDefault(); onSubmit?.(); }}><Children nodes={node.children} /></form>;
    case "FieldRow":
      return <FieldRow className="kx-kit-field" label={str(props.label) ?? ""} hint={str(props.explanation)}>{slot(node, "control")}</FieldRow>;
    case "Toolbar":
      return <Toolbar className="kx-kit-toolbar"><Children nodes={node.children} /></Toolbar>;
    case "Divider":
      return <hr className="kx-kit-divider" />;
    case "Text": {
      const lines = num(props.lines);
      return (
        <p className="kx-kit-text" data-style={str(props.style) ?? "body"} data-tone={str(props.tone) ?? "default"} data-selectable={props.selectable === true || undefined} data-clamped={lines ? true : undefined} style={lines ? { WebkitLineClamp: lines } : undefined}>
          {str(props.text)}
        </p>
      );
    }
    case "Markdown":
      return <MarkdownView source={str(props.source) ?? ""} />;
    case "Code":
      return <pre className="kx-kit-code" data-language={str(props.language)}><code>{str(props.text)}</code></pre>;
    case "Icon":
      return <span className="kx-kit-icon" data-tone={str(props.tone) ?? "default"}><Icon name={str(props.name) as IconName} size={14} /></span>;
    case "Image":
      return <ImageView props={props} />;
    case "Badge":
      return <Badge tone={(str(props.tone) ?? "neutral") as "neutral"}>{str(props.text)}</Badge>;
    case "Button":
      return (
        <Button type="button" variant={(str(props.variant) ?? "secondary") as "secondary"} density="compact" disabled={props.disabled === true} onClick={() => { onPress?.(); action?.(); }}>
          {str(props.icon) && <Icon name={str(props.icon) as IconName} size={13} />}
          {str(props.title)}
        </Button>
      );
    case "IconButton":
      return (
        <Button type="button" variant="ghost" size="icon" aria-label={str(props.label)} title={str(props.label)} disabled={props.disabled === true} onClick={() => { onPress?.(); action?.(); }}>
          <Icon name={str(props.icon) as IconName} size={14} />
        </Button>
      );
    case "TextField":
      return <TextInput props={props} kind="text" />;
    case "SearchField":
      return <TextInput props={props} kind="search" />;
    case "TextArea":
      return <TextInput props={props} kind="area" />;
    case "Checkbox":
      return (
        <label className="kx-kit-checkbox">
          <Checkbox checked={props.checked === true} disabled={props.disabled === true} label={str(props.label) ?? ""} onChange={(v) => onChange?.(v)} />
          <span>{str(props.label)}</span>
        </label>
      );
    case "Switch":
      return <input type="checkbox" role="switch" className="kx-switch" checked={props.checked === true} disabled={props.disabled === true} onChange={(e) => onChange?.(e.target.checked)} />;
    case "Select": {
      const options = (props.options ?? []) as { value: string; label: string }[];
      return (
        <Select density="compact" value={str(props.value)} disabled={props.disabled === true} onChange={(e) => onChange?.(e.target.value)}>
          {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </Select>
      );
    }
    case "Segmented": {
      const options = (props.options ?? []) as { value: string; label: string }[];
      return (
        <div className="kx-kit-segmented" role="radiogroup">
          {options.map((o) => (
            <button key={o.value} type="button" role="radio" aria-checked={o.value === props.value} onClick={() => onChange?.(o.value)}>{o.label}</button>
          ))}
        </div>
      );
    }
    case "List":
      return <ListView node={node} />;
    case "ListRow": {
      const icon = str(props.icon);
      return (
        <ListRow
          as="button"
          role={row ? "option" : undefined}
          aria-selected={row ? row.selected : undefined}
          selected={row?.selected}
          leading={icon ? <Icon name={icon as IconName} size={14} /> : undefined}
          detail={str(props.subtitle)}
          trailing={slot(node, "trailing")}
          onClick={() => { row?.select(); onPress?.(); }}
          onDoubleClick={() => row?.open()}
        >
          {str(props.title)}
        </ListRow>
      );
    }
    case "ItemRow":
      return <ItemRowView node={node} />;
    case "EmptyState":
      return (
        <EmptyState title={str(props.title) ?? ""} action={slot(node, "actions")}>
          {str(props.message)}
        </EmptyState>
      );
    case "Progress": {
      const value = num(props.value);
      return (
        <div className="kx-kit-progress" role="progressbar" aria-label={str(props.label)} aria-valuemin={0} aria-valuemax={1} aria-valuenow={value}>
          {str(props.label) && <span>{str(props.label)}</span>}
          <span className="kx-kit-progress-track" data-indeterminate={value === undefined || undefined}>
            <span style={value === undefined ? undefined : { width: `${Math.max(0, Math.min(1, value)) * 100}%` }} />
          </span>
        </div>
      );
    }
    case "Spinner":
      return <span className="kx-kit-spinner"><span className="kui-spinner" aria-hidden="true" />{str(props.label)}</span>;
    default:
      return null;
  }
}

/** Draws a tree the validator accepted. */
export function KitView({ tree, host }: { tree: Node | null; host: KitHost }) {
  return <Host.Provider value={host}>{tree ? <KitNode node={tree} /> : <Fragment />}</Host.Provider>;
}
