// Key Cite in Word's Normal template. Word loads a sideloaded add-in only for documents that use
// it; every new blank document starts from Normal.dotm, so Normal.dotm carrying Key Cite (loaded
// in the background, its pane closed) gives every new document the Key tab. Word keeps the
// template open while it runs and writes it as it quits: these edits are made while Word is
// closed. Each edit keeps a copy of the template as it was in Key's folder first, and removing
// Key Cite takes out only Key Cite's parts, so whatever else the template holds stays.
//
// The parts are the ones Word itself writes for an add-in in a document: a webextension part
// (the add-in's id, `backgroundApp` = load with the document), listed in the package's
// taskpanes part. Word may rename them when it saves; Key finds its own by the add-in's id.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";

/** Key Cite's add-in id (integrations/word-key-cite/src/manifest.xml). */
export const KEY_CITE_ID = "9f8d6ca0-6ba5-42bc-a63b-f2f2dc8b2084";

const TASKPANES = "word/webextensions/taskpanes.xml";
const TASKPANES_RELS = "word/webextensions/_rels/taskpanes.xml.rels";
const OURS = "word/webextensions/key-cite.xml";
const REL_ID = "rIdKeyCite";
const ROOT_REL_ID = "rIdKeyCitePanes";
const T_TASKPANES = "http://schemas.microsoft.com/office/2011/relationships/webextensiontaskpanes";
const T_WEBEXT = "http://schemas.microsoft.com/office/2011/relationships/webextension";
const CT_TASKPANES = "application/vnd.ms-office.webextensiontaskpanes+xml";
const CT_WEBEXT = "application/vnd.ms-office.webextension+xml";
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/** Word's Normal template, where Word for Mac keeps it. */
export function normalTemplate(): string {
  return process.env.KEY_WORD_NORMAL || join(homedir(), "Library/Group Containers/UBF8T346G9.Office/User Content.localized/Templates.localized/Normal.dotm");
}

// Normal.dotm sits in Office's group container: reading it can wait on a macOS privacy prompt,
// so no read may hold the main process for long.
const UNZIP_TIMEOUT = 5000;
const entries = (file: string): string[] => execFileSync("unzip", ["-Z1", file], { encoding: "utf8", timeout: UNZIP_TIMEOUT }).split("\n").filter(Boolean);
// unzip reads a name as a pattern ([Content_Types].xml has brackets); zip -nw takes names as they are.
const literal = (entry: string) => entry.replace(/[[\]*?\\]/g, "\\$&");
const read = (file: string, entry: string): string => execFileSync("unzip", ["-p", file, literal(entry)], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: UNZIP_TIMEOUT });
const webextensionParts = (names: string[]) => names.filter((n) => /^word\/webextensions\/[^/]+\.xml$/.test(n) && n !== TASKPANES);

/** The template's parts that are Key Cite's (any name Word gave them). */
function keyCiteParts(file: string, names = entries(file)): string[] {
  return webextensionParts(names).filter((n) => read(file, n).includes(KEY_CITE_ID));
}

/** Whether Normal.dotm carries Key Cite; null when it can't be read (no access, or no answer). */
export function templateHasKeyCite(file = normalTemplate()): boolean | null {
  if (!existsSync(file)) return false;
  try {
    return keyCiteParts(file).length > 0;
  } catch {
    return null;
  }
}

/** A copy of the template as it is, in Key's folder (kept: Key never deletes them). */
function keepCopy(file: string, backups: string): string {
  mkdirSync(backups, { recursive: true });
  const copy = join(backups, `Normal-${new Date().toISOString().replace(/[:.]/g, "-")}.dotm`);
  copyFileSync(file, copy);
  return copy;
}

/** Writes these entries into the zip (added or replaced), through a scratch folder. */
function put(file: string, parts: Record<string, string>): void {
  const scratch = mkdtempSync(join(tmpdir(), "key-normal-"));
  try {
    for (const [name, text] of Object.entries(parts)) {
      mkdirSync(dirname(join(scratch, name)), { recursive: true });
      writeFileSync(join(scratch, name), text);
    }
    execFileSync("zip", ["-q", "-X", "-nw", file, ...Object.keys(parts)], { cwd: scratch });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
const drop = (file: string, names: string[]) => names.length && execFileSync("zip", ["-q", "-nw", "-d", file, ...names]);

const relationship = (id: string, type: string, target: string) => `<Relationship Id="${id}" Type="${type}" Target="${target}"/>`;
const override = (part: string, type: string) => `<Override PartName="/${part}" ContentType="${type}"/>`;
const before = (xml: string, close: string, add: string) => (xml.includes(close) ? xml.replace(close, `${add}${close}`) : xml);

/** Adds Key Cite to the template (Word closed): loaded with every document made from it, its
 *  pane closed. Answers the copy kept first, or null when the template had it already. */
export function addKeyCite(file: string, backups: string, version: string): string | null {
  if (!existsSync(file)) throw new Error("Word has no Normal template yet: open Word once, then try again.");
  const names = entries(file);
  if (keyCiteParts(file, names).length) return null;
  const copy = keepCopy(file, backups);
  const parts: Record<string, string> = {};
  parts[OURS] =
    XML +
    `<we:webextension xmlns:we="http://schemas.microsoft.com/office/webextensions/webextension/2010/11" id="{6F1A0C8E-4B2D-4C7A-9E51-3B8D2A7C1F40}">` +
    `<we:reference id="${KEY_CITE_ID}" version="${version}" store="developer" storeType="Registry"/><we:alternateReferences/><we:properties/><we:bindings/>` +
    `<we:snapshot xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/>` +
    `<we:extLst><a:ext xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" uri="{0858819E-0033-43BF-8937-05EC82904868}"><we:backgroundApp state="1" runtimeId="Taskpane.Url"/></a:ext></we:extLst></we:webextension>`;
  const pane = `<wetp:taskpane dockstate="right" visibility="0" width="350" row="0"><wetp:webextensionref xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="${REL_ID}"/></wetp:taskpane>`;
  const ourRel = relationship(REL_ID, T_WEBEXT, "key-cite.xml");
  let types = read(file, "[Content_Types].xml");
  if (names.includes(TASKPANES)) {
    // Other add-ins are in the template too: Key Cite joins their list.
    parts[TASKPANES] = before(read(file, TASKPANES), "</wetp:taskpanes>", pane);
    parts[TASKPANES_RELS] = names.includes(TASKPANES_RELS)
      ? before(read(file, TASKPANES_RELS), "</Relationships>", ourRel)
      : `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${ourRel}</Relationships>`;
  } else {
    parts[TASKPANES] = `${XML}<wetp:taskpanes xmlns:wetp="http://schemas.microsoft.com/office/webextensions/taskpanes/2010/11">${pane}</wetp:taskpanes>`;
    parts[TASKPANES_RELS] = `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${ourRel}</Relationships>`;
    parts["_rels/.rels"] = before(read(file, "_rels/.rels"), "</Relationships>", relationship(ROOT_REL_ID, T_TASKPANES, TASKPANES));
    if (!types.includes(`/${TASKPANES}"`)) types = before(types, "</Types>", override(TASKPANES, CT_TASKPANES));
  }
  parts["[Content_Types].xml"] = before(types, "</Types>", override(OURS, CT_WEBEXT));
  put(file, parts);
  return copy;
}

/** Takes Key Cite out of the template (Word closed), leaving everything else as it is. Answers
 *  the copy kept first, or null when the template did not have it. */
export function removeKeyCite(file: string, backups: string): string | null {
  if (!existsSync(file)) return null;
  const names = entries(file);
  const ours = keyCiteParts(file, names);
  if (!ours.length) return null;
  const copy = keepCopy(file, backups);
  const parts: Record<string, string> = {};
  const targets = new Set(ours.map((n) => n.slice("word/webextensions/".length)));
  // The relationships from the taskpanes part to Key Cite's parts, and the panes that use them.
  const rels = names.includes(TASKPANES_RELS) ? read(file, TASKPANES_RELS) : "";
  const relIds: string[] = [];
  const keptRels = rels.replace(/<Relationship\b[^>]*\/>/g, (r) => {
    const target = r.match(/Target="([^"]+)"/)?.[1] ?? "";
    if (!targets.has(target.replace(/^\.\//, ""))) return r;
    const id = r.match(/Id="([^"]+)"/)?.[1];
    if (id) relIds.push(id);
    return "";
  });
  const panes = names.includes(TASKPANES) ? read(file, TASKPANES) : "";
  const keptPanes = panes.replace(/<wetp:taskpane\b[\s\S]*?<\/wetp:taskpane>/g, (p) => (relIds.some((id) => p.includes(`r:id="${id}"`)) ? "" : p));
  const others = /<wetp:taskpane\b/.test(keptPanes);
  let types = read(file, "[Content_Types].xml");
  for (const part of ours) types = types.replace(new RegExp(`<Override PartName="/${part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"[^>]*/>`), "");
  const gone = [...ours];
  if (others) {
    parts[TASKPANES] = keptPanes;
    parts[TASKPANES_RELS] = keptRels;
  } else {
    // Key Cite was the template's only add-in: its list goes too.
    gone.push(...[TASKPANES, TASKPANES_RELS].filter((n) => names.includes(n)));
    types = types.replace(new RegExp(`<Override PartName="/${TASKPANES.replace(/[./]/g, "\\$&")}"[^>]*/>`), "");
    parts["_rels/.rels"] = read(file, "_rels/.rels").replace(/<Relationship\b[^>]*webextensiontaskpanes"[^>]*\/>/g, "");
  }
  parts["[Content_Types].xml"] = types;
  drop(file, gone);
  put(file, parts);
  return copy;
}
