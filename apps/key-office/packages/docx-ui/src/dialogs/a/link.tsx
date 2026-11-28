// Insert › Link (`link`, ⌘K): link to a web page or file, a place in this document (top, headings,
// bookmarks) or an e-mail address, with the text to display. OK runs `insert.link` with `url`,
// `top`, `heading` or `bookmark`, and `text`.
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { registerDialog, type DialogComponent } from "../../state/editor";
import { Button, errorText, Field, ListBox, Note, Sheet, TextInput } from "../shared";
import { linkTargets, type LinkTargets } from "./insert-util";

type Kind = "web" | "place" | "email";

/** Percent-encodes like the egui dialog (unreserved characters kept). */
export function percentEncode(s: string): string {
  return [...new TextEncoder().encode(s)].map((b) => (/[A-Za-z0-9\-_.~]/.test(String.fromCharCode(b)) ? String.fromCharCode(b) : "%" + b.toString(16).toUpperCase().padStart(2, "0"))).join("");
}

export function mailto(address: string, subject: string): string {
  return `mailto:${address.trim()}${subject.trim() ? "?subject=" + percentEncode(subject.trim()) : ""}`;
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

type Place = { kind: "top" } | { kind: "heading"; block: number } | { kind: "bookmark"; name: string };

const LinkDialog: DialogComponent = ({ editor, props, close }) => {
  const selected = editor.state.selection.text ?? "";
  const [kind, setKind] = useState<Kind>(typeof props?.kind === "string" ? (props.kind as Kind) : "web");
  const [text, setText] = useState(selected);
  const [address, setAddress] = useState(typeof props?.url === "string" ? props.url : "");
  const [email, setEmail] = useState("");
  const [subject, setSubject] = useState("");
  const [targets, setTargets] = useState<LinkTargets>({ headings: [], bookmarks: [] });
  const [place, setPlace] = useState<string | null>("top");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    linkTargets(editor)
      .then(setTargets)
      .catch((e) => setError(errorText(e)));
  }, [editor]);

  const places: { value: string; label: ReactNode; detail?: string; place: Place }[] = [
    { value: "top", label: <strong>Top of the Document</strong>, place: { kind: "top" } },
    ...targets.headings.map((h) => ({ value: `h:${h.block}`, label: <span style={{ paddingLeft: (Math.max(1, h.level) - 1) * 14 }}>{h.text || "(empty heading)"}</span>, place: { kind: "heading", block: h.block } as Place })),
    ...targets.bookmarks.map((b) => ({ value: `b:${b}`, label: <span>{b}</span>, detail: "Bookmark", place: { kind: "bookmark", name: b } as Place })),
  ];

  const params = (): Record<string, unknown> | null => {
    let p: Record<string, unknown>;
    if (kind === "web") {
      const url = normalizeUrl(address);
      if (!url) return null;
      p = { url };
    } else if (kind === "email") {
      if (!email.trim()) return null;
      p = { url: mailto(email, subject) };
    } else {
      const chosen = places.find((x) => x.value === place)?.place;
      if (!chosen) return null;
      p = chosen.kind === "top" ? { top: true } : chosen.kind === "heading" ? { heading: chosen.block } : { bookmark: chosen.name };
    }
    if (text.trim()) p.text = text;
    return p;
  };
  const ready = params();

  return (
    <Sheet
      title="Insert Link"
      width={640}
      onOk={async () => {
        const p = params();
        if (!p) return;
        await editor.run("insert.link", p);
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
              ["place", "This Document"],
              ["email", "E-mail Address"],
            ] as [Kind, string][]
          ).map(([k, label]) => (
            <button key={k} type="button" role="radio" aria-checked={kind === k} aria-pressed={kind === k} onClick={() => setKind(k)}>
              {label}
            </button>
          ))}
        </div>
        <div className="kdx-stack">
          <Field label="Text to display:">
            <TextInput value={text} onChange={setText} placeholder={selected ? undefined : "The address, when empty"} />
          </Field>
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
                          if (!text) setText(path.split("/").pop() ?? path);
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
            <Field label="Select a place in this document:">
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
        </div>
      </div>
    </Sheet>
  );
};

registerDialog("link", LinkDialog);
