// The office editors' headless UI sweep, format-free: argument parsing, Playwright with the
// installed Chrome (always headless), console / page error / rejection / failed host call capture,
// layout checks (overflow, clipped text, overlapping labels), light and dark screenshots, the
// ribbon walk (tabs, controls, menus, galleries, submenus) over the kit's ribbon DOM, the dialog
// loop (open by `ui.dialog`, visit its tabs, fill, OK, undo), the pane loop, ribbon layout at
// several widths and the result matrix. An editor's sweep (docx-ui, pptx-ui `dev/sweep.mjs`)
// gives it a format adapter:
//
//   const sweep = new Sweep({ out, only, shots, editor: "__kdxEditor", adapter: {
//     prepare(page, doc, ctx) → [failed step messages]   // a fresh page load in context `ctx`
//     state(page) → { digest, parts, dialogs, registered, panes, view, selection, selText, backstage?, menu, … }
//     reset(page, base) → { undo: null | "ok" | "failed", clean }
//   } });
//
// In the page, `window.__sweep.ed` is the editor (the global named by `editor`) and
// `window.__sweep.log` collects errors, rejections and failed host calls.
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

// Playwright from the apps/key-office workspace (office-kit/dev → apps/key-office).
const require = createRequire(new URL("../../../../../apps/key-office/package.json", import.meta.url));

/** `--a 1 --b x,y --flag` → `{a: "1", b: "x,y", flag: "1"}`. */
export function parseArgs(argv = process.argv.slice(2)) {
  return Object.fromEntries(
    argv
      .join(" ")
      .split(/\s*--/)
      .filter(Boolean)
      .map((a) => {
        const [k, ...v] = a.split(/[\s=]+/);
        return [k, v.join(" ") || "1"];
      }),
  );
}

/** A 4×4 PNG, for Insert Picture and file pickers. */
export const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGM4EaABRwzEcQASUhQBFGG4BQAAAABJRU5ErkJggg==";

/** The installed Google Chrome (SWEEP_CHANNEL), headless. */
export async function launch() {
  const { chromium } = require("playwright");
  return chromium.launch({ headless: true, channel: process.env.SWEEP_CHANNEL ?? "chrome" });
}

/** Host refusals the UI handles (a command not available here) are notes; anything else fails:
 *  console errors, exceptions, rejections, unknown queries or commands, bad parameters. */
export const HARD_HOST = /unknown (query|command)|invalid|missing field|unknown variant|expected|panic|params|internal/i;

const MARKS = { pass: "✓", skip: "·", noop: "○", layout: "▲", warn: "△" };

export class Sweep {
  /**
   * @param {{ out: string, only?: string[] | null, shots?: boolean, editor: string, adapter: object,
   *   dialog?: string, ignore?: RegExp, hardHost?: RegExp, known?: { re: RegExp, why: string }[],
   *   fileFor?: (accept: string) => string | null }} o
   */
  constructor(o) {
    this.out = o.out;
    this.onlyList = o.only ?? null;
    this.shotsOn = o.shots !== false;
    this.editor = o.editor;
    this.adapter = o.adapter;
    /** A dialog as drawn. */
    this.dlg = o.dialog ?? ".kdx-dialog";
    /** Messages that aren't problems (probing queries the UI falls back from). */
    this.ignore = o.ignore ?? null;
    this.hardHost = o.hardHost ?? HARD_HOST;
    /** Known host / engine gaps, `[{ re, why }]`: matching errors are notes, and a record that
     *  passed otherwise is a warning naming the gap. */
    this.known = o.known ?? [];
    this.gaps = [];
    this.results = [];
    this.soft = [];
    this.consoleBuf = [];
    /** Added to every record (an editor's sweep sets it per part). */
    this.part = null;
    this.t0 = Date.now();
    mkdirSync(join(o.out, "shots"), { recursive: true });
    this.picture = join(o.out, "picture.png");
    writeFileSync(this.picture, Buffer.from(PNG, "base64"));
    /** The file a picker accepting `accept` gets (null: cancelled). */
    this.fileFor = o.fileFor ?? (() => this.picture);
  }

  only = (id) => !this.onlyList || this.onlyList.some((o) => id.toLowerCase().includes(o.toLowerCase()));

  // ── pages ─────────────────────────────────────────────────────────────────
  initScript() {
    return `
// Every load starts from the default UI (no remembered tab, QAT or panes), with the full ribbon
// (the sweeps walk its tabs and groups).
try {
  for (const k of Object.keys(localStorage)) if (!/^kdx-theme$/.test(k)) localStorage.removeItem(k);
  for (const ns of ["key-docx", "key-pptx"]) localStorage.setItem(ns + ".ribbonMode", '"full"');
} catch {}
window.__sweep = window.__sweep || { log: [] };
Object.defineProperty(window.__sweep, "ed", { get: () => window[${JSON.stringify(this.editor)}], configurable: true });
window.addEventListener("unhandledrejection", (e) => window.__sweep.log.push({ kind: "rejection", text: String(e.reason && e.reason.message || e.reason) }));
window.addEventListener("error", (e) => window.__sweep.log.push({ kind: "error", text: String(e.message) }));
`;
  }

  /** A page with the sweep's capture: console errors, page errors, dialogs dismissed, file pickers
   *  given the sweep's picture, popups closed. */
  async newPage(browser, width = 2200, height = 1000) {
    const page = await browser.newPage({ viewport: { width, height } });
    await page.addInitScript(this.initScript());
    page.on("console", (m) => {
      if (m.type() !== "error") return;
      const t = m.text();
      if (/Failed to load resource.*404/.test(t) && !/__kdx|\/src\//.test(m.location()?.url ?? "")) return;
      this.consoleBuf.push({ kind: "console", text: t });
    });
    page.on("pageerror", (e) => this.consoleBuf.push({ kind: "pageerror", text: e.message }));
    page.on("dialog", (d) => d.dismiss().catch(() => {}));
    // File pickers get the file `fileFor(accept)` names (the sweep's picture by default); none cancels.
    page.on("filechooser", async (fc) => {
      const accept = (await fc.element().getAttribute("accept").catch(() => "")) ?? "";
      const file = this.fileFor(accept);
      await fc.setFiles(file ? file : []).catch(() => {});
    });
    page.on("popup", (p) => p.close().catch(() => {}));
    return page;
  }

  /** Logs the editor's failed host calls into `__sweep.log` (except `quiet` command or query names). */
  async wrapHost(page, quiet = []) {
    await page.evaluate((quiet) => {
      const S = window.__sweep;
      const ed = S.ed;
      if (ed.client.__wrapped) return;
      const run = ed.client.run.bind(ed.client);
      ed.client.run = (method, a, b, c) =>
        run(method, a, b, c).catch((e) => {
          const name = a && (a.name || a.id);
          if (!quiet.includes(name)) S.log.push({ kind: "host", text: `${method}${name ? ` ${name}` : ""}: ${e && e.message ? e.message : e}` });
          throw e;
        });
      ed.client.__wrapped = true;
    }, quiet);
  }

  /** The editor once it stays the same: in development React mounts it twice (StrictMode), and the
   *  first one's document is closed. */
  async editorReady(page, selector) {
    await page.waitForFunction(({ sel }) => window.__sweep?.ed && (!sel || document.querySelector(sel)), { sel: selector ?? null }, { timeout: 60000 });
    await page.waitForFunction(
      () => {
        const S = (window.__sweepStable ??= { ed: null, since: 0 });
        if (S.ed !== window.__sweep.ed) Object.assign(S, { ed: window.__sweep.ed, since: performance.now() });
        return performance.now() - S.since > 700;
      },
      null,
      { timeout: 60000, polling: 100 },
    );
  }

  /** What went wrong since the last drain: console, page errors, the page's log. */
  async drain(page) {
    const log = await page.evaluate(() => {
      const l = window.__sweep?.log ?? [];
      if (window.__sweep) window.__sweep.log = [];
      return l;
    });
    const out = [...this.consoleBuf.splice(0), ...log];
    return this.ignore ? out.filter((e) => !this.ignore.test(e.text)) : out;
  }

  // ── results ───────────────────────────────────────────────────────────────
  record(r) {
    if (this.part && !r.part) r.part = this.part;
    if (this.soft.length) r.notes = this.soft;
    this.soft = [];
    if (this.gaps.length) {
      r.gaps = [...new Set(this.gaps)];
      if (r.status === "pass" || r.status === "noop") r.status = "warn";
      r.note = [r.note, `known gap: ${r.gaps.join("; ")}`].filter(Boolean).join("; ");
    }
    this.gaps = [];
    this.results.push(r);
    const mark = MARKS[r.status] ?? "✗";
    console.log(`${mark} ${r.area.padEnd(9)} ${r.doc.padEnd(16).slice(0, 16)} ${r.id}${r.note ? `  — ${r.note}` : ""}`);
  }

  /** The hard errors (soft host refusals become the next record's notes). */
  errText(errs) {
    const hard = [];
    for (const e of errs) {
      const t = `[${e.kind}] ${e.text}`.slice(0, 300);
      const gap = this.known.find((k) => k.re.test(e.text));
      if (gap) this.gaps.push(gap.why);
      else if (e.kind === "host" && !this.hardHost.test(e.text)) this.soft.push(t);
      else if (e.kind === "console" && /^\[notify\]/.test(e.text) && !this.hardHost.test(e.text)) this.soft.push(t);
      else hard.push(t);
    }
    return hard;
  }

  // ── layout ────────────────────────────────────────────────────────────────
  /** Elements under `selector` that overflow it, are clipped, or overlap each other (as shown:
   *  clipped by their scrollers, text by its glyph boxes). */
  async layoutIssues(page, selector) {
    return page.evaluate((selector) => {
      const roots = [...document.querySelectorAll(selector)];
      const out = [];
      const name = (el) => {
        const t = (el.getAttribute("aria-label") || el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 40);
        return `${el.tagName.toLowerCase()}${el.className && typeof el.className === "string" ? "." + el.className.split(" ")[0] : ""}${t ? ` "${t}"` : ""}`;
      };
      const ownText = (el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      const clipsOf = new Map();
      /** The element's box cut by every clipping ancestor (up to the root); null when nothing shows. */
      const shown = (el, root, r = el.getBoundingClientRect(), self = false) => {
        let [l, t, rt, b] = [r.left, r.top, r.right, r.bottom];
        for (let a = self ? el : el.parentElement; a && a !== root.parentElement; a = a.parentElement) {
          let c = clipsOf.get(a);
          if (c === undefined) {
            const cs = getComputedStyle(a);
            c = cs.overflowX !== "visible" || cs.overflowY !== "visible" ? a.getBoundingClientRect() : null;
            clipsOf.set(a, c);
          }
          if (c) [l, t, rt, b] = [Math.max(l, c.left), Math.max(t, c.top), Math.min(rt, c.right), Math.min(b, c.bottom)];
        }
        return rt - l >= 1 && b - t >= 1 ? { left: l, top: t, right: rt, bottom: b } : null;
      };
      const textRect = (el) => {
        const range = document.createRange();
        let box = null;
        for (const n of el.childNodes) {
          if (n.nodeType !== 3 || !n.textContent.trim()) continue;
          range.selectNodeContents(n);
          const r = range.getBoundingClientRect();
          box = box ? { left: Math.min(box.left, r.left), top: Math.min(box.top, r.top), right: Math.max(box.right, r.right), bottom: Math.max(box.bottom, r.bottom) } : { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
        }
        return box;
      };
      const visible = (el) => {
        const r = el.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) return false;
        const cs = getComputedStyle(el);
        return cs.visibility !== "hidden" && cs.display !== "none" && Number(cs.opacity) > 0.05;
      };
      for (const root of roots) {
        const rr = root.getBoundingClientRect();
        if (rr.right > innerWidth + 1 || rr.bottom > innerHeight + 1 || rr.left < -1 || rr.top < -1) out.push({ kind: "offscreen", el: name(root), rect: [rr.x, rr.y, rr.width, rr.height].map(Math.round) });
        const all = [...root.querySelectorAll("*")].filter(visible).filter((el) => !el.closest("svg") || el.tagName === "svg");
        // Clipped text: a box narrower than its own text without an ellipsis.
        for (const el of all) {
          if (!ownText(el) || el.matches("input, textarea, select, option")) continue;
          const cs = getComputedStyle(el);
          // Clamped lines (-webkit-line-clamp) end in an ellipsis of their own.
          if (cs.webkitLineClamp && cs.webkitLineClamp !== "none") continue;
          if (el.scrollWidth > el.clientWidth + 2 && cs.overflowX !== "visible" && cs.textOverflow !== "ellipsis" && el.clientWidth > 0 && shown(el, root)) out.push({ kind: "clipped", el: name(el) });
        }
        // Escaping the root sideways (not inside a scroller).
        const scrollers = all.filter((el) => /(auto|scroll)/.test(getComputedStyle(el).overflowX));
        for (const el of all) {
          if (scrollers.some((s) => s !== el && s.contains(el))) continue;
          if (getComputedStyle(el).position === "fixed") continue;
          const r = el.getBoundingClientRect();
          if (r.right > rr.right + 2 || r.left < rr.left - 2) out.push({ kind: "overflow", el: name(el), by: Math.round(Math.max(r.right - rr.right, rr.left - r.left)) });
        }
        // Overlapping labels: text and controls that cross each other where they show.
        const leaves = all.filter((el) => el.matches("button, input:not([type=checkbox]):not([type=radio]), select, textarea") || ownText(el)).slice(0, 600);
        const boxes = leaves.map((el) => {
          // Text as drawn: its glyphs, cut by its own box when that clips (an ellipsis).
          const text = ownText(el) && !el.matches("button, input, select, textarea");
          const own = text ? textRect(el) : el.getBoundingClientRect();
          return own ? shown(el, root, own, text) : null;
        });
        for (let i = 0; i < leaves.length; i++)
          for (let j = i + 1; j < leaves.length; j++) {
            const a = boxes[i], b = boxes[j];
            if (!a || !b) continue;
            const x = leaves[i], y = leaves[j];
            if (x.contains(y) || y.contains(x)) continue;
            // A field's own adornments (unit suffix, stepper, clear button) sit inside it.
            const field = (e) => e.closest(".kdx-number, .kdx-combo, .kdx-search, .kdxb-field, [data-adorned]");
            if (field(x) && field(x) === field(y)) continue;
            const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
            const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
            if (w > 3 && h > 3) out.push({ kind: "overlap", el: `${name(x)} × ${name(y)}` });
          }
      }
      const seen = new Set();
      return out.filter((x) => {
        const k = `${x.kind}|${x.el}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    }, selector);
  }

  async setTheme(page, theme) {
    await page.evaluate((t) => (t ? (document.documentElement.dataset.theme = t) : delete document.documentElement.dataset.theme), theme);
    await page.waitForTimeout(80);
  }

  /** Light and dark screenshots of the last `selector` (else the page), as `shots/<file>-<theme>.png`. */
  async shots(page, file, selector) {
    if (!this.shotsOn) return;
    for (const theme of ["light", "dark"]) {
      await this.setTheme(page, theme);
      const path = join(this.out, "shots", `${file}-${theme}.png`);
      const el = selector ? page.locator(selector).last() : null;
      if (el && (await el.count())) await el.screenshot({ path }).catch(() => page.screenshot({ path }));
      else await page.screenshot({ path });
    }
    await this.setTheme(page, "light");
  }

  // ── dialogs ───────────────────────────────────────────────────────────────
  /** Typical values into the top dialog: `[["check" | "uncheck" | "toggle" | "radio", label], ["text", label, value]`
   *  (inputs, selects, text areas), `["button", label]` (buttons, options, tabs by text or aria-label)`]`. */
  async fill(page, steps) {
    for (const [kind, label, value] of steps) {
      await page.evaluate(
        ({ kind, label, value, dlg: sel }) => {
          const dlg = [...document.querySelectorAll(sel)].pop();
          if (!dlg) return;
          // A check box or radio button by its label; anything else by its aria-label or label.
          const toggle = kind === "check" || kind === "uncheck" || kind === "toggle" || kind === "radio";
          const want = toggle ? "input[type=checkbox], input[type=radio]" : "input, select, textarea";
          const byLabel = () => {
            const direct = dlg.querySelector(`[aria-label="${label}"]`);
            if (direct && (!toggle || direct.matches(want))) return direct;
            for (const l of dlg.querySelectorAll("label, .kdx-field, .kdx-row, span, div")) {
              const own = [...l.childNodes].filter((n) => n.nodeType === 3 || n.matches?.("span, b, strong")).map((n) => n.textContent).join(" ").trim().replace(/:$/, "");
              if (own === label) {
                const input = l.querySelector(want) ?? (l.htmlFor ? document.getElementById(l.htmlFor) : null) ?? l.parentElement?.querySelector(want);
                if (input) return input;
              }
            }
            return null;
          };
          const setValue = (el, v) => {
            const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
            Object.getOwnPropertyDescriptor(proto, "value").set.call(el, v);
            el.dispatchEvent(new Event("input", { bubbles: true }));
            el.dispatchEvent(new Event("change", { bubbles: true }));
            el.dispatchEvent(new FocusEvent("blur", { bubbles: false }));
            el.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
          };
          if (kind === "button") {
            const all = [...dlg.querySelectorAll("button, [role=option], [role=tab]")];
            const el = all.find((b) => b.textContent.trim() === label) ?? all.find((b) => b.getAttribute("aria-label") === label);
            if (!el) return;
            // List options pick on the press, buttons on the click.
            if (el.matches("[role=option]")) for (const t of ["mousedown", "mouseup"]) el.dispatchEvent(new MouseEvent(t, { bubbles: true, button: 0 }));
            return el.click();
          }
          const el = byLabel();
          if (!el) return;
          if (kind === "check" || kind === "radio") {
            if (!el.checked) el.click();
          } else if (kind === "uncheck") {
            if (el.checked) el.click();
          } else if (kind === "toggle") {
            el.click();
          } else setValue(el, value);
        },
        { kind, label, value, dlg: this.dlg },
      );
      await page.waitForTimeout(120);
    }
  }

  /**
   * Every dialog id: opened by `ui.dialog` in its context, its tabs visited, filled, OK (or its
   * default button), checked against the document, undone. `c`: `{ ids, skip: {id: why},
   * context: {id: ctx}, defaultContext, fill: {id: steps}, noDocChange: Set, expectOkError: Set,
   * noUndo: Set, keepOpen: Set, cancel: Set (Cancel instead of OK), then: {id: steps after OK},
   * args: {id: ui.dialog params} }`.
   */
  async sweepDialogs(page, doc, docLabel, c) {
    const A = this.adapter;
    const has = (set, id) => !!set && set.has(id);
    for (const id of c.ids.filter(this.only)) {
      if (c.skip?.[id]) {
        this.record({ area: "dialog", doc: docLabel, id, status: "skip", note: c.skip[id] });
        continue;
      }
      const want = c.context?.[id] ?? c.defaultContext ?? "text";
      {
        const failed = await A.prepare(page, doc, want);
        if (failed.length) this.record({ area: "context", doc: docLabel, id: `${want} for ${id}`, status: "fail", note: failed.join("; ") });
      }
      const base = await A.state(page);
      await this.drain(page);
      const r = { area: "dialog", doc: docLabel, id, status: "pass", errors: [], layout: [] };
      const args = c.args?.[id] ?? {};
      await page.evaluate(({ id, args }) => window.__sweep.ed.run("ui.dialog", { ...args, name: id }).catch((e) => window.__sweep.log.push({ kind: "run", text: String(e?.message ?? e) })), { id, args });
      const opened = await page
        .waitForSelector(this.dlg, { timeout: 2500 })
        .then(() => true)
        .catch(() => false);
      await page.waitForTimeout(400);
      if (!opened) {
        r.status = "fail";
        r.note = "did not open";
      } else {
        r.layout = await this.layoutIssues(page, this.dlg);
        await this.shots(page, `dialog-${docLabel}-${id}`, this.dlg);
        // Tabs inside the dialog: visit each for errors and layout.
        const tabSel = `:is(${this.dlg}) .kdx-tabs [role=tab]`;
        const tabCount = await page.locator(tabSel).count();
        for (let i = 1; i < tabCount; i++) {
          await page.locator(tabSel).nth(i).click({ timeout: 1000 }).catch(() => {});
          await page.waitForTimeout(200);
          r.layout.push(...(await this.layoutIssues(page, this.dlg)).map((x) => ({ ...x, tab: i })));
        }
        if (tabCount > 1) await page.locator(tabSel).first().click({ timeout: 1000 }).catch(() => {});
        if (!has(c.cancel, id) && c.fill?.[id]) await this.fill(page, c.fill[id]);
        const sheetsBefore = await page.locator(this.dlg).count();
        if (has(c.cancel, id)) {
          // Cancel only: OK would leave the page or write files.
          const cancel = page.locator(`:is(${this.dlg}) button`, { hasText: /^(Cancel|Close)$/ }).last();
          if (await cancel.count()) await cancel.click({ timeout: 2000 }).catch(() => {});
          else await page.keyboard.press("Escape");
          await page.waitForTimeout(300);
          r.okNote = "cancelled";
        } else {
          const ok = page.locator(`:is(${this.dlg}) [data-variant=primary]`).last();
          if (!(await ok.count())) r.okNote = "no OK (closes only)";
          else {
            r.okLabel = (await ok.textContent())?.trim();
            if (await ok.isDisabled()) r.okNote = "OK disabled with defaults";
            else {
              await ok.click({ timeout: 2000 }).catch(() => {});
              await page.waitForTimeout(500);
              // What OK asks next (a question sheet over the dialog).
              if (c.then?.[id]) {
                await this.fill(page, c.then[id]);
                await page.waitForTimeout(500);
              }
            }
          }
        }
        const after = await A.state(page);
        const errorShown = await page.locator(`:is(${this.dlg}) :is(.kdx-error, .kdxb-error)`).last().textContent({ timeout: 200 }).catch(() => null);
        if (errorShown) r.okError = errorShown.trim();
        const sheetsAfter = await page.locator(this.dlg).count();
        r.opened = after.dialogs.filter((d) => !base.dialogs.includes(d) && d !== id);
        r.stillOpen = !r.okNote && sheetsAfter >= sheetsBefore && !r.opened.length && !has(c.keepOpen, id);
        r.changed = A.changedParts(base, after);
        if (after.digest !== base.digest) {
          const rs = await A.reset(page, base);
          r.undo = rs.undo;
          if (rs.undo !== "ok" && !has(c.noUndo, id)) r.status = "fail";
        } else await A.reset(page, base);
      }
      r.errors = this.errText(await this.drain(page));
      if (r.errors.length) r.status = "fail";
      if (has(c.expectOkError, id) && r.okError) [r.okError, r.stillOpen, r.okNote] = [null, false, `refused the defaults: ${r.okError}`];
      if (r.okError || r.stillOpen) r.status = "fail";
      if (r.status === "pass" && opened && !r.okNote && !r.changed?.length && !has(c.noDocChange, id) && !r.opened?.length && !has(c.keepOpen, id)) r.status = "noop";
      if (r.layout.length && r.status === "pass") r.status = "layout";
      r.note = [r.note, r.okNote, r.okError && `OK error: ${r.okError}`, r.changed?.length ? `changed ${r.changed.join("+")}` : null, r.undo && `undo ${r.undo}`, r.opened?.length && `${r.okLabel} opened ${r.opened.join(",")}`, r.stillOpen && `still open after ${r.okLabel}`, r.layout.length ? `${r.layout.length} layout` : null, r.errors.length ? r.errors[0] : null]
        .filter(Boolean)
        .join("; ");
      this.record(r);
    }
  }

  // ── panes ─────────────────────────────────────────────────────────────────
  /** Every pane id: shown on `ctx`, checked for layout and errors, screenshot, hidden. */
  async sweepPanes(page, doc, docLabel, ids, ctx, label = ctx) {
    const A = this.adapter;
    const failed = await A.prepare(page, doc, ctx);
    if (failed.length) this.record({ area: "context", doc: docLabel, id: `${label} (panes)`, status: "fail", note: failed.join("; ") });
    for (const id of ids.filter(this.only)) {
      const base = await A.state(page);
      await this.drain(page);
      await page.evaluate((id) => window.__sweep.ed.togglePane(id, true), id);
      const shown = await page
        .waitForSelector(`[data-pane="${id}"]`, { timeout: 2500 })
        .then(() => true)
        .catch(() => false);
      await page.waitForTimeout(700);
      const r = { area: "pane", doc: docLabel, id, status: shown ? "pass" : "fail", note: shown ? "" : "not shown" };
      if (shown) {
        r.layout = await this.layoutIssues(page, `[data-pane="${id}"]`);
        await this.shots(page, `pane-${docLabel}-${id}`, `[data-pane="${id}"]`);
      }
      await page.evaluate((id) => window.__sweep.ed.togglePane(id, false), id);
      await A.reset(page, base);
      r.errors = this.errText(await this.drain(page));
      if (r.errors.length) r.status = "fail";
      if (r.layout?.length && r.status === "pass") r.status = "layout";
      r.note = [r.note, r.layout?.length ? `${r.layout.length} layout` : null, r.errors[0]].filter(Boolean).join("; ");
      this.record(r);
    }
  }

  // ── ribbon ────────────────────────────────────────────────────────────────
  async controlsOf(page) {
    return page.evaluate(() => {
      const body = document.querySelector(".kr-ribbon-body");
      if (!body) return [];
      return [...body.querySelectorAll("button, input[type=checkbox]")].map((b, i) => ({
        i,
        label: (b.getAttribute("aria-label") || b.getAttribute("data-kt") || b.textContent || "").trim().replace(/\s+/g, " ").slice(0, 60),
        cmd: b.getAttribute("data-cmd"),
        params: b.getAttribute("data-params"),
        disabled: b.disabled,
        menu: b.getAttribute("aria-haspopup") === "menu" || b.classList.contains("kr-split-arrow") || b.classList.contains("kr-combo-arrow"),
        group: b.closest("[data-group]")?.getAttribute("data-group") ?? b.closest(".kr-group")?.querySelector(".kr-group-title")?.textContent ?? "",
      }));
    });
  }

  async selectTab(page, name) {
    return page.evaluate((name) => {
      const tab = [...document.querySelectorAll(".kr-tabs [role=tab], .kr-tabs .kr-tab")].find((t) => t.textContent.trim() === name);
      if (!tab) return false;
      tab.click();
      return true;
    }, name);
  }

  async tabSelected(page, name) {
    return page.evaluate((t) => [...document.querySelectorAll(".kr-tabs [role=tab]")].some((x) => x.textContent.trim() === t && x.getAttribute("aria-selected") === "true"), name);
  }

  async clickControl(page, c) {
    return page.evaluate((c) => {
      const body = document.querySelector(".kr-ribbon-body");
      const list = [...body.querySelectorAll("button, input[type=checkbox]")];
      let el = list[c.i];
      const lab = (b) => (b.getAttribute("aria-label") || b.getAttribute("data-kt") || b.textContent || "").trim().replace(/\s+/g, " ").slice(0, 60);
      if (!el || lab(el) !== c.label) el = list.find((b) => lab(b) === c.label && b.getAttribute("data-cmd") === c.cmd);
      if (!el) return false;
      el.click();
      return true;
    }, c);
  }

  /** The rows of the open menu (its galleries' tiles, palettes' swatches). */
  async menuRows(page) {
    return page.evaluate(() => {
      const m = [...document.querySelectorAll(".kr-popover")].pop() ?? [...document.querySelectorAll(".kr-menu")].pop();
      if (!m) return [];
      const items = [...m.querySelectorAll("[data-row], [data-i], .kr-gallery-tile, [role=option], .kr-colors button")];
      return items.map((el, k) => ({ k, label: (el.getAttribute("aria-label") || el.getAttribute("title") || el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 50), disabled: el.getAttribute("aria-disabled") === "true" || el.disabled, submenu: el.hasAttribute("data-submenu") }));
    });
  }

  async clickMenuRow(page, k) {
    return page.evaluate((k) => {
      const m = [...document.querySelectorAll(".kr-popover")].pop() ?? [...document.querySelectorAll(".kr-menu")].pop();
      if (!m) return false;
      const items = [...m.querySelectorAll("[data-row], [data-i], .kr-gallery-tile, [role=option], .kr-colors button")];
      const el = items[k];
      if (!el) return false;
      el.click();
      return true;
    }, k);
  }

  /** Clicks the first row of the open submenu; its label, or null. */
  async clickSubmenuFirst(page) {
    return page.evaluate(() => {
      const menus = [...document.querySelectorAll(".kr-menu")];
      if (menus.length < 2) return null;
      const first = menus[menus.length - 1].querySelector("[data-row]:not([aria-disabled=true]), [data-i]");
      if (!first) return null;
      const label = first.textContent.trim().slice(0, 40);
      first.click();
      return label;
    });
  }

  /** What happened after an action. */
  outcome(base, after) {
    const o = [];
    if (after.dialogs.length > base.dialogs.length) {
      const id = after.dialogs[after.dialogs.length - 1];
      o.push(after.registered[after.registered.length - 1] ? `dialog ${id}` : `UNREGISTERED dialog ${id}`);
    }
    const newPanes = after.panes.filter((p) => !base.panes.includes(p));
    if (newPanes.length) o.push(`pane ${newPanes.join(",")}`);
    if (after.backstage && !base.backstage) o.push("backstage");
    if (after.digest !== base.digest) o.push(`doc ${this.adapter.changedParts(base, after).join("+")}`);
    if (after.view !== base.view) o.push("view");
    if (after.selection !== base.selection) o.push("selection");
    if (after.menu) o.push("menu");
    return o;
  }

  /**
   * One ribbon tab in context `ctx`: the tab's layout, then every enabled control clicked (menus:
   * each row, galleries their first three tiles and the last, submenus their first row), each
   * checked and undone. `skip`: `{ label: RegExp, cmd: RegExp }` controls never clicked.
   */
  async sweepTab(page, doc, docLabel, tab, ctx, skip = {}) {
    const A = this.adapter;
    const reopen = async () => {
      await A.prepare(page, doc, ctx);
      await this.selectTab(page, tab);
      await page.waitForTimeout(250);
    };
    await A.prepare(page, doc, ctx);
    if (!(await this.selectTab(page, tab))) {
      this.record({ area: "tab", doc: docLabel, id: tab, status: "fail", note: `tab not shown in context ${ctx}` });
      return;
    }
    await page.waitForTimeout(300);
    const tabErrors = this.errText(await this.drain(page));
    const layout = await this.layoutIssues(page, ".kr-ribbon-body");
    this.record({ area: "tab", doc: docLabel, id: tab, status: tabErrors.length ? "fail" : layout.length ? "layout" : "pass", layout, errors: tabErrors, note: [layout.length ? `${layout.length} layout` : "", tabErrors[0]].filter(Boolean).join("; ") });
    await this.shots(page, `tab-${docLabel}-${tab.replace(/\W+/g, "_")}`, ".kr-ribbon-body");
    const controls = await this.controlsOf(page);
    let dirty = false;
    for (const c of controls) {
      if (c.disabled || (skip.label && skip.label.test(c.label))) continue;
      if (c.cmd && skip.cmd && skip.cmd.test(c.cmd)) {
        this.record({ area: "ribbon", doc: docLabel, id: `${tab} › ${c.group} › ${c.label}`, status: "skip", note: c.cmd });
        continue;
      }
      // A contextual tab goes when its selection does (undo deselects a picture): start again.
      if (!dirty && !(await this.tabSelected(page, tab))) dirty = true;
      if (dirty) {
        await reopen();
        dirty = false;
      }
      const base = await A.state(page);
      await this.drain(page);
      const id = `${tab} › ${c.group} › ${c.label || c.cmd || `#${c.i}`}`;
      if (!(await this.clickControl(page, c))) {
        this.record({ area: "ribbon", doc: docLabel, id, status: "fail", note: "control vanished" });
        dirty = true;
        continue;
      }
      await page.waitForTimeout(350);
      const after = await A.state(page);
      const did = this.outcome(base, after);
      const errors = this.errText(await this.drain(page));
      let menuRows = 0;
      let menuFails = 0;
      if (after.menu && c.menu) {
        const rows = await this.menuRows(page);
        await A.reset(page, base);
        // Galleries: the first three tiles and the last.
        const pick = rows.filter((r, k) => !r.disabled && (rows.length <= 40 || k < 3 || k === rows.length - 1 || (!/^\s*$/.test(r.label) && k < 40)));
        for (const row of pick) {
          if (!(await this.tabSelected(page, tab))) await reopen();
          const b2 = await A.state(page);
          await this.clickControl(page, c);
          await page.waitForTimeout(250);
          const clicked = await this.clickMenuRow(page, row.k);
          await page.waitForTimeout(row.submenu ? 300 : 350);
          let subNote = "";
          if (row.submenu) {
            const sub = await this.clickSubmenuFirst(page);
            subNote = sub ? ` › ${sub}` : " (empty submenu)";
            await page.waitForTimeout(350);
          }
          const a2 = await A.state(page);
          const e2 = this.errText(await this.drain(page));
          const did2 = this.outcome(b2, a2).filter((x) => x !== "menu");
          const rs = await A.reset(page, b2);
          menuRows++;
          const rid = `${id} ▸ ${row.label || `#${row.k}`}${subNote}`;
          const st = !clicked || e2.length || rs.undo === "failed" || did2.some((x) => x.startsWith("UNREGISTERED")) ? "fail" : did2.length ? "pass" : "noop";
          if (st === "fail") menuFails++;
          this.record({ area: "menu", doc: docLabel, id: rid, status: st, errors: e2, note: [!clicked ? "row vanished" : "", did2.join(", "), rs.undo && `undo ${rs.undo}`, e2[0]].filter(Boolean).join("; ") });
          if (!rs.clean) await reopen();
        }
        this.record({ area: "ribbon", doc: docLabel, id, status: errors.length ? "fail" : "pass", errors, note: [`menu ${menuRows} rows${menuFails ? `, ${menuFails} failed` : ""}`, errors[0]].filter(Boolean).join("; ") });
        continue;
      }
      const rs = await A.reset(page, base);
      const st = errors.length || rs.undo === "failed" || did.some((x) => x.startsWith("UNREGISTERED")) ? "fail" : did.length ? "pass" : "noop";
      this.record({ area: "ribbon", doc: docLabel, id, status: st, cmd: c.cmd, errors, note: [c.cmd, st === "noop" ? `selection "${base.selText}"` : null, did.join(", "), rs.undo && `undo ${rs.undo}`, errors[0]].filter(Boolean).join("; ") });
      if (!rs.clean) dirty = true;
    }
  }

  /**
   * The ribbon's tabs at each width (and theme): groups fold, nothing may overflow, clip or overlap.
   * `tabs(page)` → `[[tab, ctx]]` once the page is prepared in `ctx` (the first entry's).
   */
  async sweepLayout(browser, doc, docLabel, { widths = [1024, 1440], themes = [null], tabs, ctx = "text" }) {
    const A = this.adapter;
    for (const width of widths) {
      const page = await this.newPage(browser, width);
      let at = ctx;
      await A.prepare(page, doc, ctx);
      const list = await tabs(page);
      for (const [tab, tabCtx] of list) {
        if ((tabCtx ?? ctx) !== at) {
          at = tabCtx ?? ctx;
          await A.prepare(page, doc, at);
        }
        if (!(await this.selectTab(page, tab))) {
          this.record({ area: "layout", doc: docLabel, id: `${tab} @${width}px`, status: "fail", note: `tab not shown in context ${at}` });
          continue;
        }
        await page.waitForTimeout(250);
        for (const theme of themes) {
          if (theme) await this.setTheme(page, theme);
          const layout = await this.layoutIssues(page, ".kr-ribbon-body");
          const errors = this.errText(await this.drain(page));
          const id = `${tab} @${width}px${theme ? ` ${theme}` : ""}`;
          this.record({ area: "layout", doc: docLabel, id, status: errors.length ? "fail" : layout.length ? "layout" : "pass", layout, errors, note: [layout.slice(0, 3).map((x) => `${x.kind} ${x.el}`).join(" | "), errors[0]].filter(Boolean).join("; ") });
        }
        await this.shots(page, `ribbon-${width}-${tab}`, ".kr-ribbon-body");
      }
      await page.close();
    }
  }

  // ── matrix ────────────────────────────────────────────────────────────────
  /** Counts per `keys` (record fields) and status, as a padded table; `columns`: the statuses,
   *  `map`: status → column. */
  matrixLines({ keys = ["area", "doc"], widths = [10, 16], columns = ["pass", "noop", "layout", "fail", "skip"], map = (s) => s, results = this.results } = {}) {
    const rows = {};
    for (const r of results) {
      const k = keys.map((x) => r[x] ?? "").join("|");
      rows[k] ??= { key: keys.map((x) => r[x] ?? ""), ...Object.fromEntries(columns.map((c) => [c, 0])) };
      const col = map(r.status);
      rows[k][col] = (rows[k][col] ?? 0) + 1;
    }
    const cw = columns.map((c) => Math.max(4, c.length));
    const head = keys.map((k, i) => (i === keys.length - 1 ? k.padEnd(widths[i]) + " " : k.padEnd(widths[i]))).join(" ") + " " + columns.map((c, i) => c.padStart(cw[i])).join("  ");
    const lines = [head];
    for (const m of Object.values(rows)) lines.push(m.key.map((v, i) => (i === 0 ? String(v).padEnd(widths[i]) : String(v).padEnd(widths[i]).slice(0, widths[i]))).join(" ") + "  " + columns.map((c, i) => String(m[c]).padStart(cw[i])).join("  "));
    return lines;
  }

  /** Prints and writes `summary.txt` and `results.json`; failures (`failLine` null: not listed)
   *  and `extra` lines after the matrix. Sets the exit code. */
  finish({ matrix = {}, extra = [], failLine = (r) => `  ${r.area} ${r.doc} ${r.id}: ${r.note}` } = {}) {
    const lines = ["", `Sweep (${Math.round((Date.now() - this.t0) / 1000)} s): ${this.out}`, ...this.matrixLines(matrix)];
    const fails = this.results.filter((r) => r.status === "fail");
    if (fails.length && failLine) lines.push("", "Failures:", ...fails.map(failLine));
    lines.push(...extra);
    console.log(lines.join("\n"));
    writeFileSync(join(this.out, "results.json"), JSON.stringify(this.results, null, 1));
    writeFileSync(join(this.out, "summary.txt"), lines.join("\n") + "\n");
    process.exitCode = fails.length ? 1 : 0;
    return lines;
  }
}
