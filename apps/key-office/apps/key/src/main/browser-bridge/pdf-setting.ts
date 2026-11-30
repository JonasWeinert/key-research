// Whether a browser is set to download PDFs instead of showing them. With that setting a PDF
// the Key extension opens in a tab is also saved to the person's Downloads folder (the
// extension still hands Key its copy), so Key says so and where to change it.
//   Chromium browsers: "Download PDFs" in chrome://settings/content/pdfDocuments, kept in each
//     profile's Preferences as plugins.always_open_pdf_externally.
//   Firefox: Settings › General › Applications › Portable Document Format (PDF) › Save File,
//     kept in the profile's handlers.json (application/pdf, action 0), or the built-in viewer
//     switched off (pdfjs.disabled in prefs.js).
// Only those values are read; nothing is written.
import { readFile, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

/** Where each browser keeps its profiles, under ~/Library/Application Support (macOS). */
const CHROMIUM_FOLDERS: Record<string, string> = {
  chrome: "Google/Chrome",
  edge: "Microsoft Edge",
  brave: "BraveSoftware/Brave-Browser",
  arc: "Arc/User Data",
  vivaldi: "Vivaldi",
};
/** Where the person changes it, to show (browsers do not let another app open these addresses). */
export const PDF_SETTING_ADDRESS: Record<"chrome" | "firefox", string> = {
  chrome: "chrome://settings/content/pdfDocuments",
  firefox: "about:preferences#general",
};

const json = async (file: string): Promise<any> => JSON.parse(await readFile(file, "utf8"));
const folders = async (dir: string) => (await readdir(dir, { withFileTypes: true }).catch(() => [])).filter((e) => e.isDirectory()).map((e) => e.name);

/** A Chromium profile's answer: whether it downloads PDFs, and whether Key's extension is in it. */
export function chromiumProfile(preferences: any, secure: any): { downloads: boolean; hasExtension: boolean } {
  const extensions = Object.values({ ...(preferences?.extensions?.settings ?? {}), ...(secure?.extensions?.settings ?? {}) }) as { path?: string; manifest?: { name?: string } }[];
  return {
    downloads: preferences?.plugins?.always_open_pdf_externally === true,
    hasExtension: extensions.some((e) => /key-browser|browser-extension[\\/](chrome|firefox)/i.test(e?.path ?? "") || e?.manifest?.name === "Key"),
  };
}
/** A Firefox profile's answer from its handlers.json and prefs.js. */
export function firefoxDownloads(handlers: any, prefs: string): boolean {
  const pdf = handlers?.mimeTypes?.["application/pdf"];
  // 0: save the file. Asking every time (ask) is not a download by itself.
  if (pdf && pdf.action === 0 && pdf.ask !== true) return true;
  return /user_pref\("pdfjs\.disabled",\s*true\)/.test(prefs);
}

/** Whether this browser saves PDFs to disk instead of showing them: true or false when its
 * profiles could be read, nothing when they could not (not installed, another system). The
 * profiles that have Key's extension decide; when none can be told, any profile does. */
export async function downloadsPdfs(browser: { id: string; kind: "chrome" | "firefox" }, home = process.env.KEY_COOKIE_IMPORT_HOME || homedir()): Promise<boolean | undefined> {
  if (process.platform !== "darwin" && !process.env.KEY_COOKIE_IMPORT_HOME) return undefined;
  const support = join(home, "Library", "Application Support");
  if (browser.kind === "firefox") {
    const root = join(support, "Firefox", "Profiles");
    const profiles = await folders(root);
    if (!profiles.length) return undefined;
    const answers = await Promise.all(
      profiles.map(async (name) => firefoxDownloads(await json(join(root, name, "handlers.json")).catch(() => undefined), await readFile(join(root, name, "prefs.js"), "utf8").catch(() => ""))),
    );
    return answers.some(Boolean);
  }
  const folder = CHROMIUM_FOLDERS[browser.id];
  if (!folder) return undefined;
  const root = join(support, folder);
  const profiles = (await folders(root)).filter((name) => name === "Default" || /^Profile \d+$/.test(name));
  const read = (
    await Promise.all(
      profiles.map(async (name) => {
        const preferences = await json(join(root, name, "Preferences")).catch(() => undefined);
        return preferences ? chromiumProfile(preferences, await json(join(root, name, "Secure Preferences")).catch(() => undefined)) : undefined;
      }),
    )
  ).filter((p): p is { downloads: boolean; hasExtension: boolean } => !!p);
  if (!read.length) return undefined;
  const mine = read.filter((p) => p.hasExtension);
  return (mine.length ? mine : read).some((p) => p.downloads);
}
