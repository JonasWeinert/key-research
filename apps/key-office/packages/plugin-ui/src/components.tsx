// The kit as typed React components. Each is a host element the reconciler knows by name;
// slot props (`accessory`, `control`, `trailing`, `actions`) render into a KeySlot so the tree
// carries them as named slots. Key draws every one of them natively.
import { createElement, type ReactElement, type ReactNode } from "react";
import { SLOT } from "./reconciler";

type Tone = "default" | "secondary" | "accent" | "success" | "warning" | "danger";
type BadgeTone = "neutral" | "info" | "success" | "warning" | "danger";
export interface Option { value: string; label: string }
/** A catalogue action run directly by the shell, as this plugin. */
export type ActionRef = string | { name: string; params?: Record<string, unknown> };

const slot = (name: string, content: ReactNode) => (content == null || content === false ? null : createElement(SLOT, { name, key: `slot:${name}` }, content));
const el = (type: string, props: object, ...children: ReactNode[]): ReactElement => createElement(type, props, ...children);

export function Stack({ children, ...props }: { direction?: "vertical" | "horizontal"; gap?: "none" | "small" | "medium" | "large"; align?: "start" | "center" | "end" | "stretch"; children?: ReactNode }) {
  return el("Stack", props, children);
}
export function Section({ accessory, children, ...props }: { title?: string; footer?: string; accessory?: ReactNode; children?: ReactNode }) {
  return el("Section", props, children, slot("accessory", accessory));
}
export function Form({ children, ...props }: { onSubmit?: () => void; children?: ReactNode }) {
  return el("Form", props, children);
}
export function FieldRow({ control, ...props }: { label: string; explanation?: string; control?: ReactNode }) {
  return el("FieldRow", props, slot("control", control));
}
export function Toolbar({ children }: { children?: ReactNode }) {
  return el("Toolbar", {}, children);
}
export function Divider() {
  return el("Divider", {});
}
/** Text from `text` or from string children. */
export function Text({ children, text, ...props }: { text?: string; children?: string | number | (string | number)[]; style?: "body" | "caption" | "headline" | "title" | "monospaced"; tone?: Tone; lines?: number; selectable?: boolean }) {
  const content = text ?? (Array.isArray(children) ? children.join("") : children === undefined ? "" : String(children));
  return el("Text", { ...props, text: content });
}
export function Markdown(props: { source: string }) {
  return el("Markdown", props);
}
export function Code(props: { text: string; language?: string }) {
  return el("Code", props);
}
export function Icon(props: { name: string; tone?: Tone }) {
  return el("Icon", props);
}
export function Image(props: { src: string; alt?: string; width?: number; height?: number }) {
  return el("Image", props);
}
export function Badge(props: { text: string; tone?: BadgeTone }) {
  return el("Badge", props);
}
export function Button(props: { title: string; icon?: string; variant?: "primary" | "secondary" | "ghost" | "danger"; disabled?: boolean; onPress?: () => void; action?: ActionRef }) {
  return el("Button", props);
}
export function IconButton(props: { icon: string; label: string; disabled?: boolean; onPress?: () => void; action?: ActionRef }) {
  return el("IconButton", props);
}
export function TextField(props: { value?: string; placeholder?: string; disabled?: boolean; onChange?: (value: string) => void; onSubmit?: (value: string) => void }) {
  return el("TextField", props);
}
export function SearchField(props: { value?: string; placeholder?: string; onChange?: (value: string) => void; onSubmit?: (value: string) => void }) {
  return el("SearchField", props);
}
export function TextArea(props: { value?: string; placeholder?: string; rows?: number; onChange?: (value: string) => void }) {
  return el("TextArea", props);
}
export function Checkbox(props: { label: string; checked?: boolean; disabled?: boolean; onChange?: (checked: boolean) => void }) {
  return el("Checkbox", props);
}
export function Switch(props: { checked?: boolean; disabled?: boolean; onChange?: (checked: boolean) => void }) {
  return el("Switch", props);
}
export function Select(props: { value?: string; options: Option[]; disabled?: boolean; onChange?: (value: string) => void }) {
  return el("Select", props);
}
export function Segmented(props: { value?: string; options: Option[]; onChange?: (value: string) => void }) {
  return el("Segmented", props);
}
/** Rows are matched to `selection` by their React `key`. */
export function List({ children, ...props }: { selection?: string | string[] | null; onSelect?: (selection: string | string[] | null) => void; onOpen?: (key: string) => void; emptyTitle?: string; children?: ReactNode }) {
  return el("List", props, children);
}
export function ListRow({ trailing, ...props }: { title: string; subtitle?: string; icon?: string; onPress?: () => void; trailing?: ReactNode }) {
  return el("ListRow", props, slot("trailing", trailing));
}
/** A library item drawn by Key as everywhere else. */
export function ItemRow({ trailing, ...props }: { itemId: string; onPress?: () => void; trailing?: ReactNode }) {
  return el("ItemRow", props, slot("trailing", trailing));
}
export function EmptyState({ actions, ...props }: { title: string; message?: string; icon?: string; actions?: ReactNode }) {
  return el("EmptyState", props, slot("actions", actions));
}
/** `value` from 0 to 1; without one the bar is indeterminate. */
export function Progress(props: { value?: number; label?: string }) {
  return el("Progress", props);
}
export function Spinner(props: { label?: string }) {
  return el("Spinner", props);
}
