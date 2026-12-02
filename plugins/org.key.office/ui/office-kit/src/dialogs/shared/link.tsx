// Insert Link, every editor's: link to a web page or file, a place in this document (Word: top,
// headings, bookmarks; PowerPoint: a slide) or an e-mail address, with the text to display and
// (where the editor keeps one) a ScreenTip. The places, the starting link and what OK runs come from
// the editor's binding.
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import type { DialogComponent, EditorController, EditorRegistry } from "../../state/editor";
import { Button, errorText, Field, ListBox, Note, Sheet, TextInput } from "../index";
import "./insert.css";

export type LinkKind = "web" | "place" | "email";

/** Percent-encodes like the egui dialog (unreserved characters kept). */
export function percentEncode(s: string): string {
  return [...new TextEncoder().encode(s)].map((b) => (/[A-Za-z0-9\-_.~]/.test(String.fromCharCode(b)) ? String.fromCharCode(b) : "%" + b.toString(16).toUpperCase().padStart(2, "0"))).join("");
}

export function mailto(address: string, subject: string): string {
  return `mailto:${address.trim()}${subject.trim() ? "?subject=" + percentEncode(subject.trim()) : ""}`;
}

/** A `mailto:` link's address and subject. */
export function parseMailto(url: string): { address: string; subject: string } {
  const rest = url.replace(/^mailto:/i, "");
  const [address, query = ""] = rest.split("?");
  const subject = new URLSearchParams(query).get("subject") ?? "";
  return { address: decodeURIComponent(address), subject };
}

/** A typed address as a link: `example.org` → `https://example.org`, a path → `file://`. */
export function normalizeUrl(text: string): string {
  const t = text.trim();
  if (!t) return t;
  if (/^[a-z][a-z0-9+.-]*:/i.test(t) || t.startsWith("#")) return t;
  if (t.startsWith("/") || t.startsWith("~")) return "file://" + encodeURI(t);
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t)) return "mailto:" + t;
  if (/^www\.|^[^\s/]+\.[a-z]{2,}(\/|$)/i.test(t)) return "https://" + t;
  return t;
}

/** A place in this document the link can go to. */
export interface LinkPlace {
  value: string;
  label: ReactNode;
  detail?: string;
}

/** The link the dialog opens with (editing an existing one). */
export interface LinkSeed {
  kind?: LinkKind;
  url?: string;
  email?: string;
  subject?: string;
  place?: string | null;
  text?: string;
  tooltip?: string;
}

/** What OK applies. `url` is normalized (web) or a `mailto:` (email); `place` is a `LinkPlace.value`. */
export type LinkChoice = ({ kind: "web"; url: string } | { kind: "email"; url: string } | { kind: "place"; place: string }) & { text: string; tooltip: string };

/** What an editor's Insert Link can do. */
export interface LinkBinding {
  title?: string;
  /** The place kind's button ("This Document"). */
  placeLabel?: string;
  /** The places list's heading. */
  placesTitle?: string;
  /** Places shown before the loaded ones (Top of the Document). */
  fixedPlaces?: LinkPlace[];
  /** The place picked at first. */
  defaultPlace?: string | null;
  places: (editor: EditorController) => Promise<LinkPlace[]>;
  /** The ScreenTip box. */
  tooltip?: boolean;
  /** Whether "Text to display" is offered (default: always). */
  showText?: (editor: EditorController) => boolean;
  /** The link being edited, if any. */
  seed?: (editor: EditorController, props?: Record<string, unknown>) => Promise<LinkSeed | null>;
  apply: (editor: EditorController, choice: LinkChoice) => Promise<void>;
}

export function LinkBody({ editor, props, close, binding }: { editor: EditorController; props?: Record<string, unknown>; close: () => void; binding: LinkBinding }) {
  const selected = editor.state.selection.text ?? "";
  const [kind, setKind] = useState<LinkKind>(typeof props?.kind === "string" ? (props.kind as LinkKind) : "web");
  const [text, setText] = useState(selected);
  const [address, setAddress] = useState(typeof props?.url === "string" ? props.url : "");
  const [email, setEmail] = useState("");
  const [subject, setSubject] = useState("");
  const [tooltip, setTooltip] = useState("");
  const [loaded, setLoaded] = useState<LinkPlace[]>([]);
  const [place, setPlace] = useState<string | null>(binding.defaultPlace === undefined ? (binding.fixedPlaces?.[0]?.value ?? null) : binding.defaultPlace);
  const [error, setError] = useState<string | null>(null);
  const showText = binding.showText ? binding.showText(editor) : true;
  useEffect(() => {
    binding
      .places(editor)
      .then(setLoaded)
      .catch((e) => setError(errorText(e)));
  }, [editor, binding]);
  useEffect(() => {
    let live = true;
    binding
      .seed?.(editor, props)
      .then((s) => {
        if (!live || !s) return;
        if (s.kind) setKind(s.kind);
        if (s.url !== undefined) setAddress(s.url);
        if (s.email !== undefined) setEmail(s.email);
        if (s.subject !== undefined) setSubject(s.subject);
        if (s.place !== undefined) setPlace(s.place);
        if (s.text !== undefined) setText(s.text);
        if (s.tooltip !== undefined) setTooltip(s.tooltip);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, binding]);

  const places = [...(binding.fixedPlaces ?? []), ...loaded];

  const choice = (): LinkChoice | null => {
    const common = { text: showText && text.trim() ? text : "", tooltip: binding.tooltip ? tooltip : "" };
    if (kind === "web") {
      const url = normalizeUrl(address);
      return url ? { kind, url, ...common } : null;
    }
    if (kind === "email") return email.trim() ? { kind, url: mailto(email, subject), ...common } : null;
    return place !== null && places.some((x) => x.value === place) ? { kind, place, ...common } : null;
  };
  const ready = choice();

  return (
    <Sheet
      title={binding.title ?? "Insert Link"}
      width={640}
      onOk={async () => {
        const c = choice();
        if (!c) return;
        await binding.apply(editor, c);
        close();
      }}
      okDisabled={!ready}
      close={close}
      error={error}
      name="link"
    >
      <div className="kdx-link">
        <div className="kdx-link-kinds" role="radiogroup" aria-label="Link to">
          {(
            [
              ["web", "Web Page or File"],
              ["place", binding.placeLabel ?? "This Document"],
              ["email", "E-mail Address"],
            ] as [LinkKind, string][]
          ).map(([k, label]) => (
            <button key={k} type="button" role="radio" aria-checked={kind === k} aria-pressed={kind === k} onClick={() => setKind(k)}>
              {label}
            </button>
          ))}
        </div>
        <div className="kdx-stack">
          {showText && (
            <Field label="Text to display:">
              <TextInput value={text} onChange={setText} placeholder={selected ? undefined : "The address, when empty"} />
            </Field>
          )}
          {kind === "web" && (
            <>
              <Field label="Address:">
                <div className="kdx-inline" style={{ flexWrap: "nowrap" }}>
                  <TextInput value={address} onChange={setAddress} placeholder="https://" autoFocus width="100%" />
                  {editor.host.files && (
                    <Button
                      onClick={async () => {
                        const path = await editor.host.files!.open({ filters: [{ name: "All Files", extensions: ["*"] }] });
                        if (path) {
                          setAddress("file://" + encodeURI(path));
                          if (!text && showText) setText(path.split("/").pop() ?? path);
                        }
                      }}
                    >
                      Browse…
                    </Button>
                  )}
                </div>
              </Field>
              {address.trim() && normalizeUrl(address) !== address.trim() && <Note>Links to {normalizeUrl(address)}</Note>}
            </>
          )}
          {kind === "place" && (
            <Field label={binding.placesTitle ?? "Select a place in this document:"}>
              <ListBox label="Places" height={230} items={places.map(({ value, label, detail }) => ({ value, label, detail }))} value={place} onChange={setPlace} />
            </Field>
          )}
          {kind === "email" && (
            <>
              <Field label="E-mail address:">
                <TextInput value={email} onChange={(v) => setEmail(v.replace(/^mailto:/i, ""))} placeholder="name@example.org" autoFocus />
              </Field>
              <Field label="Subject:">
                <TextInput value={subject} onChange={setSubject} />
              </Field>
            </>
          )}
          {binding.tooltip && (
            <Field label="ScreenTip:">
              <TextInput value={tooltip} onChange={setTooltip} placeholder="Shown when the pointer rests on the link" />
            </Field>
          )}
        </div>
      </div>
    </Sheet>
  );
}

/** Registers Insert Link under `id`. */
export function registerLinkDialog(registry: EditorRegistry, id: string, binding: LinkBinding): void {
  const Dialog: DialogComponent = ({ editor, props, close }) => <LinkBody editor={editor} props={props} close={close} binding={binding} />;
  registry.registerDialog(id, Dialog);
}
