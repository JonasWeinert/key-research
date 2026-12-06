// The hidden textarea that takes the document's keyboard input: typing (beforeinput), IME
// composition and dead keys (composition events), clipboard (copy/cut/paste events), and keys the
// host's keymap decides (input.key). It sits at the caret so the IME candidate window opens there.
// Every keystroke is one round trip, queued, never waited for.
import type { Modifiers } from "../engine/protocol";
import type { EditorController } from "../state/editor";
import type { CaretCause } from "./caret";
import type { Op } from "./input-queue";
import { perf } from "./perf";
import { modsOf } from "./view";

/** What the sink needs from the surface it types into: the canvas (`CanvasView`), or another text
 *  story with a view of its own (PowerPoint's notes pane), on the same editor. */
export interface InputSinkView {
  /** The sink's textarea goes in here. */
  readonly root: HTMLElement;
  /** The scrolling element (its offset in `root` places the textarea). */
  readonly scroller: { readonly offsetLeft: number; readonly offsetTop: number };
  readonly caret: { poke(): void };
  readonly doc: number;
  /** The caret in the scroller's content px (the IME window opens there). */
  caretContentRect(): { x: number; y: number; h: number } | null;
  scrollOffset(): { left: number; top: number };
  setFocused(focused: boolean): void;
  setCause(cause: CaretCause): void;
  /** Sends an op through the document's ordered input queue. */
  send<R>(op: Op<R>): void;
}

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** Keys that never type text and always go to the host's keymap. */
const EDIT_KEYS = new Set([
  "Enter",
  "Tab",
  "Backspace",
  "Delete",
  "Escape",
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Insert",
  "F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "F9", "F10", "F11", "F12",
]);

/** A combo like "Mod+Shift+B" in one spelling for event and registry. */
export function comboOf(e: { key: string; code: string; shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean }, mac = isMac): string {
  const parts: string[] = [];
  const mod = mac ? e.metaKey : e.ctrlKey;
  if (mod) parts.push("mod");
  if (mac && e.ctrlKey) parts.push("ctrl");
  if (!mac && e.metaKey) parts.push("meta");
  if (e.altKey) parts.push("alt");
  if (e.shiftKey) parts.push("shift");
  parts.push(keyName(e));
  return parts.join("+");
}

function keyName(e: { key: string; code: string }): string {
  if (/^Key[A-Z]$/.test(e.code)) return e.code.slice(3).toLowerCase();
  if (/^Digit\d$/.test(e.code)) return e.code.slice(5);
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key.toLowerCase();
  return k === " " ? "space" : k;
}

/** "Mod+Shift+B" / "Ctrl+Alt+1" → the spelling `comboOf` gives. */
export function normalizeShortcut(s: string, mac = isMac): string {
  const parts = s.split("+").map((p) => p.trim()).filter(Boolean);
  if (s.endsWith("++")) parts.push("+");
  const key = parts.pop()?.toLowerCase() ?? "";
  const mods = new Set(parts.map((p) => p.toLowerCase()).map((p) => (p === "cmd" || p === "command" || p === "⌘" ? (mac ? "mod" : "meta") : p === "control" ? "ctrl" : p === "option" || p === "opt" ? "alt" : p)));
  if (!mac && mods.has("ctrl")) {
    mods.delete("ctrl");
    mods.add("mod");
  }
  const order = ["mod", "ctrl", "meta", "alt", "shift"];
  return [...order.filter((m) => mods.has(m)), key === "space" ? "space" : key].join("+");
}

export class InputSink {
  readonly el: HTMLTextAreaElement;
  private composing = false;
  private pasteTextOnly = false;
  private copyPending: number | null = null;
  private shortcuts: Set<string> | null = null;
  private shortcutsFrom: unknown = null;

  constructor(
    private readonly view: InputSinkView,
    private readonly editor: EditorController,
  ) {
    const t = document.createElement("textarea");
    t.className = "kdx-input";
    t.setAttribute("aria-label", "Document");
    t.setAttribute("aria-multiline", "true");
    t.setAttribute("autocomplete", "off");
    t.setAttribute("autocorrect", "off");
    t.setAttribute("autocapitalize", "off");
    t.setAttribute("spellcheck", "false");
    t.setAttribute("data-gramm", "false");
    t.wrap = "off";
    this.el = t;
    view.root.appendChild(t);
    t.addEventListener("keydown", this.onKeyDown);
    t.addEventListener("beforeinput", this.onBeforeInput);
    t.addEventListener("input", this.onInput);
    t.addEventListener("compositionstart", this.onCompositionStart);
    t.addEventListener("compositionend", this.onCompositionEnd);
    t.addEventListener("copy", (e) => this.onCopy(e, false));
    t.addEventListener("cut", (e) => this.onCopy(e, true));
    t.addEventListener("paste", this.onPaste);
    t.addEventListener("focus", () => view.setFocused(true));
    t.addEventListener("blur", () => view.setFocused(false));
  }

  focus(): void {
    if (document.activeElement !== this.el) this.el.focus({ preventScroll: true });
  }

  /** Keeps the textarea at the caret (IME window placement); called every frame. */
  place(): void {
    const c = this.view.caretContentRect();
    const s = this.view.scrollOffset();
    const st = this.el.style;
    if (!c) return;
    const x = c.x - s.left + this.view.scroller.offsetLeft;
    const y = c.y - s.top + this.view.scroller.offsetTop;
    st.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    st.height = `${Math.max(8, Math.round(c.h))}px`;
    st.fontSize = `${Math.max(8, Math.round(c.h * 0.8))}px`;
  }

  destroy(): void {
    this.el.remove();
  }

  private get doc() {
    return this.view.doc;
  }

  private knownShortcut(combo: string): boolean {
    if (this.shortcutsFrom !== this.editor.commandList) {
      this.shortcutsFrom = this.editor.commandList;
      this.shortcuts = new Set(this.editor.commandList.filter((c) => c.shortcut).flatMap((c) => c.shortcut.split(/\s*[,;|]\s*/)).map((s) => normalizeShortcut(s)));
    }
    return !!this.shortcuts?.has(combo);
  }

  // ── keys ────────────────────────────────────────────────────────────
  private onKeyDown = (e: KeyboardEvent) => {
    if (this.editor.handleKey(e)) {
      e.preventDefault();
      return;
    }
    if (e.isComposing || this.composing || e.keyCode === 229) return;
    this.view.caret.poke();
    const mod = isMac ? e.metaKey : e.ctrlKey;
    // Clipboard keys: the copy/cut/paste events that follow carry the clipboard.
    if (mod && !e.altKey && (e.code === "KeyC" || e.code === "KeyX" || e.code === "KeyV")) {
      this.pasteTextOnly = e.code === "KeyV" && e.shiftKey;
      if (e.code !== "KeyV") {
        // Some engines fire no copy event without a DOM selection: fall back to the async clipboard.
        const cut = e.code === "KeyX";
        this.copyPending = window.setTimeout(() => {
          this.copyPending = null;
          this.copy(null, cut);
        }, 0);
      }
      return;
    }
    const printable = [...e.key].length === 1;
    const combo = comboOf(e);
    // Text keys (incl. ⌥-characters on macOS) arrive as beforeinput.
    if (printable && !e.metaKey && !e.ctrlKey && !this.knownShortcut(combo)) return;
    if (!EDIT_KEYS.has(e.key) && !this.knownShortcut(combo) && (e.metaKey || e.ctrlKey)) {
      // Not the document's (⌘W, ⌘Q, ⌘R…): leave it to the app and the browser.
      if (!mod || !printable) return;
      // Unknown ⌘-letter: still let the host's keymap try, unless the app reserves it.
      if (/^mod\+(w|q|r|t|n|m|h|comma|,|`)$/.test(combo) || /^mod\+shift\+(r|t|w|n)$/.test(combo)) return;
    }
    if (!EDIT_KEYS.has(e.key) && !printable && !e.metaKey && !e.ctrlKey && !e.altKey) {
      // Lone modifiers, media keys, …
      if (e.key === "Shift" || e.key === "Alt" || e.key === "Control" || e.key === "Meta" || e.key === "CapsLock" || e.key === "Unidentified" || e.key === "Dead") return;
    }
    e.preventDefault();
    this.key(e.key, e.code, modsOf(e), e.repeat);
  };

  /** Sends a key to the host's keymap (also the harness's benchmarks). */
  key(key: string, code: string, mods: Modifiers, repeat = false): void {
    const t0 = performance.now();
    const args = { doc: this.doc, key, code, mods, repeat: repeat || undefined };
    this.view.setCause("keys");
    this.view.send({
      kind: "key",
      send: () => this.editor.client.run("input.key", args),
      patchOf: (r) => r.patch,
      then: (r) => perf.keyPatched(t0, r.patch.rev, !!r.patch.changedPages),
    });
  }

  // ── text ────────────────────────────────────────────────────────────
  private onBeforeInput = (e: InputEvent) => {
    if (e.isComposing || this.composing) return;
    switch (e.inputType) {
      case "insertText":
      case "insertReplacementText": {
        e.preventDefault();
        const text = e.data ?? e.dataTransfer?.getData("text/plain") ?? "";
        if (text) this.typeText(text);
        return;
      }
      case "insertLineBreak":
      case "insertParagraph":
      case "insertFromPaste":
      case "insertFromDrop":
      case "deleteContentBackward":
      case "deleteContentForward":
      case "deleteWordBackward":
      case "deleteWordForward":
      case "historyUndo":
      case "historyRedo":
        // Keys already went to the host (or the paste event handles it).
        e.preventDefault();
        return;
      default:
        if (!e.inputType.startsWith("insertComposition")) e.preventDefault();
    }
  };

  /** Types `text` at the selection (also the harness's benchmarks). */
  typeText(text: string): void {
    const t0 = performance.now();
    const doc = this.doc;
    this.view.setCause("keys");
    this.view.send({
      kind: "text",
      send: () => this.editor.client.run("input.text", { doc, text }),
      patchOf: (r) => r.patch,
      then: (r) => {
        perf.keyPatched(t0, r.patch.rev, !!r.patch.changedPages);
        this.editor.notifyText(text);
      },
    });
  }

  // ── IME ─────────────────────────────────────────────────────────────
  private onCompositionStart = () => {
    this.composing = true;
  };

  private onInput = (e: Event) => {
    const ie = e as InputEvent;
    if (!this.composing && !ie.isComposing) {
      // Anything that slipped through: send it as text and keep the textarea empty.
      const v = this.el.value;
      this.el.value = "";
      if (v) this.typeText(v);
      return;
    }
    const text = this.el.value;
    // Cursor inside the marked text, in characters (Unicode scalar values).
    const cursor = [...text.slice(0, this.el.selectionEnd ?? text.length)].length;
    const doc = this.doc;
    this.view.setCause("keys");
    this.view.send({
      kind: "compose",
      send: () => this.editor.client.run("input.compose", { doc, text, cursor }),
      patchOf: (r) => r.patch,
    });
  };

  private onCompositionEnd = (e: CompositionEvent) => {
    this.composing = false;
    const text = e.data ?? this.el.value;
    this.el.value = "";
    const doc = this.doc;
    const t0 = performance.now();
    this.view.setCause("keys");
    this.view.send({
      kind: "commit",
      send: () => this.editor.client.run("input.commitComposition", { doc, text }),
      patchOf: (r) => r.patch,
      then: (r) => {
        perf.keyPatched(t0, r.patch.rev, !!r.patch.changedPages);
        if (text) this.editor.notifyText(text);
      },
    });
  };

  // ── clipboard ───────────────────────────────────────────────────────
  private onCopy(e: ClipboardEvent, cut: boolean): void {
    if (this.copyPending !== null) {
      clearTimeout(this.copyPending);
      this.copyPending = null;
    }
    e.preventDefault();
    this.copy(e, cut);
  }

  private copy(e: ClipboardEvent | null, cut: boolean): void {
    const sel = this.editor.state.selection;
    if (sel.collapsed && !sel.handles?.length) return;
    // Synchronously what we have (the selection text), then the host's full html/rtf.
    if (e?.clipboardData && sel.text) e.clipboardData.setData("text/plain", sel.text);
    const doc = this.doc;
    let answer!: (r: { html: string; text: string; rtf?: string }) => void;
    let fail!: (err: unknown) => void;
    const data = new Promise<{ html: string; text: string; rtf?: string }>((res, rej) => {
      answer = res;
      fail = rej;
    });
    this.writeClipboard(data);
    this.view.setCause("keys");
    this.view.send({
      kind: "copy",
      send: () => this.editor.client.run("input.copy", { doc, cut: cut || undefined }),
      patchOf: (r) => r.patch,
      then: (r) => answer(r),
      failed: (err) => fail(err),
    });
  }

  private writeClipboard(data: Promise<{ html: string; text: string; rtf?: string }>): void {
    const host = this.editor.host.clipboard;
    if (host) {
      void data.then((d) => host.write(d)).catch(() => {});
      return;
    }
    if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) return;
    try {
      // Promised items keep the user activation of this key press while the host answers.
      const item = new ClipboardItem({
        "text/plain": data.then((d) => new Blob([d.text], { type: "text/plain" })),
        "text/html": data.then((d) => new Blob([d.html], { type: "text/html" })),
      });
      navigator.clipboard.write([item]).catch(() => {});
    } catch {
      /* the synchronous text stays */
    }
  }

  private onPaste = (e: ClipboardEvent) => {
    e.preventDefault();
    const cd = e.clipboardData;
    if (!cd) return;
    const textOnly = this.pasteTextOnly;
    this.pasteTextOnly = false;
    // A citation copied in the host app goes in as a live citation (Paste as Text keeps its text).
    const cited = textOnly ? null : this.editor.host.clipboard?.citation?.(cd);
    if (cited?.length) {
      void import("../citations/controller").then(({ controllerFor }) => {
        const citations = controllerFor(this.editor);
        if (citations) void citations.pasteCitation(cited);
      });
      return;
    }
    const html = textOnly ? undefined : cd.getData("text/html") || undefined;
    const text = cd.getData("text/plain") || undefined;
    const rtf = textOnly ? undefined : cd.getData("text/rtf") || this.editor.host.clipboard?.readRtf?.() || undefined;
    const image = textOnly || html ? null : [...cd.items].find((i) => i.kind === "file" && i.type.startsWith("image/"))?.getAsFile();
    const doc = this.doc;
    const mode = textOnly ? ("textOnly" as const) : undefined;
    const push = (binary?: Uint8Array) => {
      this.view.setCause("keys");
      this.view.send({
        kind: "paste",
        send: () => this.editor.client.run("input.paste", { doc, html, text, rtf, imageMime: binary ? image!.type : undefined, mode }, binary),
        patchOf: (r) => r.patch,
      });
    };
    if (image) void image.arrayBuffer().then((b) => push(new Uint8Array(b)));
    else push();
  };
}
