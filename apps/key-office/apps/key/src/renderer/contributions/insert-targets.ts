// The `documents.insertTargets` seam (multi; crates/key-plugin-api seam.rs): the places an
// output — a review's table, figure or text, later other exports — can be inserted into. Each
// provider lists its places as they are now (the open Word documents, the notes being edited,
// linked .tex and .md files, the browser's editors, Word and LibreOffice through their add-ins)
// and says when that list changes; a consumer shows the union of the providers that are on.
// Providers only place a payload the engine already built (`review.output.insert`); the link
// back in it lets "refresh from review" find the output again.
import { useEffect, useMemo, useState } from "react";
import type { IconName } from "../icons";
import { ContributionPoint, useContributionPoint, type PluginId } from "./registry";

/** What the engine builds a payload for (key-review's `outputs::insert::Target`). */
export type InsertKind = "docx" | "note" | "latex" | "googleDocs" | "generic" | "file" | "wordDesktop" | "libreOffice";

/** The engine's payload (key-review's `Payload`): HTML, text or LaTeX, wrapped in its marker. */
export interface InsertPayload {
  target: InsertKind;
  marker: string;
  bookmark: string;
  link: string;
  html?: string | null;
  text?: string | null;
  latex?: string | null;
  preamble?: string[];
  figure?: { format: "svg" | "png"; svg: string; pngBase64?: string; width: number; height: number; alt: string } | null;
  fileName?: string | null;
  citations?: string[];
  /** For a `file` place: what the engine wrote (it places these itself). */
  placed?: { path: string; replaced: boolean; files: string[] };
}

/** What a place is given besides the payload: the workspace the output comes from. */
export interface InsertContext {
  workspaceId: string;
}

/** One place an output can go now. */
export interface InsertPlace {
  /** Unique across providers: `<provider>:<place>`. */
  id: string;
  label: string;
  detail: string;
  icon: IconName;
  /** The payload it takes. */
  target: InsertKind;
  /** For a `file` place: the file, so the engine builds the payload for its kind (.tex, .md). */
  path?: string;
  /** Runs before the engine builds the payload (an open file saves its pending edits). */
  prepare?(): Promise<void>;
  /** Places it and says what happened ("Inserted at the cursor"). */
  run(payload: InsertPayload, context: InsertContext): Promise<string>;
}

export interface InsertTargetProvider {
  places(): InsertPlace[];
  /** Calls `listener` when its places change (a document opened, a note closed). */
  onChange?(listener: () => void): () => void;
}

export const insertTargets = new ContributionPoint<{ id: string; order?: number }, InsertTargetProvider>(
  "documents.insertTargets",
  (d) => d.id,
  (d) => d.order ?? 0,
);

/** Contributes a provider; `order` sorts providers (lower first). */
export function provideInsertTargets(owner: PluginId, id: string, provider: InsertTargetProvider, order = 0): () => void {
  return insertTargets.contribute(owner, { id, order }, provider);
}

/** Every place from the providers that are on, in their order. */
export function insertPlaces(): InsertPlace[] {
  return insertTargets.all().flatMap((e) => {
    try {
      return e.native.places();
    } catch {
      return [];
    }
  });
}

/** `insertPlaces`, kept current as providers come and go and their places change. */
export function useInsertPlaces(): InsertPlace[] {
  const revision = useContributionPoint(insertTargets);
  const [tick, setTick] = useState(0);
  const providers = useMemo(() => insertTargets.all().map((e) => e.native), [revision]);
  useEffect(() => {
    const offs = providers.map((p) => p.onChange?.(() => setTick((t) => t + 1)));
    return () => offs.forEach((off) => off?.());
  }, [providers]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => insertPlaces(), [providers, tick]);
}

/** The HTML a payload pastes as: its HTML, else its figure as an image, with the link-back. */
export function payloadHtml(p: InsertPayload): string {
  if (p.html) return p.html.includes(p.link) ? p.html : `<div data-key-review="${p.link}">${p.html}</div>`;
  if (p.figure) {
    const src = p.figure.format === "png" && p.figure.pngBase64 ? `data:image/png;base64,${p.figure.pngBase64}` : `data:image/svg+xml;base64,${toBase64(p.figure.svg)}`;
    return `<figure data-key-review="${p.link}"><img src="${src}" alt="${escapeAttr(p.figure.alt)}" width="${Math.round(p.figure.width)}" height="${Math.round(p.figure.height)}"></figure>`;
  }
  return `<p data-key-review="${p.link}">${escapeText(p.text ?? "")}</p>`;
}

/** The block the browser extension inserts (document-api.js `block`). */
export function extensionBlock(p: InsertPayload) {
  return {
    html: p.html ?? (p.figure ? payloadHtml(p) : undefined),
    text: p.text ?? undefined,
    latex: p.latex ?? undefined,
    preamble: p.preamble ?? [],
    image: p.figure ? { format: p.figure.format, svg: p.figure.svg, pngBase64: p.figure.pngBase64, alt: p.figure.alt, width: p.figure.width, height: p.figure.height, fileName: p.fileName ?? undefined } : undefined,
    marker: p.marker,
    link: p.link,
  };
}

/** HTML and plain text (LaTeX for a LaTeX payload) on the clipboard. */
export async function copyPayload(p: InsertPayload): Promise<string> {
  const text = p.latex ?? p.text ?? "";
  const html = payloadHtml(p);
  try {
    await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([html], { type: "text/html" }), "text/plain": new Blob([text || html], { type: "text/plain" }) })]);
  } catch {
    await navigator.clipboard.writeText(text || html);
  }
  return "Copied to the clipboard";
}

const toBase64 = (text: string) => btoa(unescape(encodeURIComponent(text)));
const escapeAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const escapeText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
